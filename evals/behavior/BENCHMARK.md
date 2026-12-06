# Behavior Eval Benchmark Snapshot

> 이 스냅샷은 온디스크 `evals/behavior/results/*/aggregate-result.json` 원본을 [`summarize-results.mjs`](../scripts/summarize-results.mjs)로 집계한 실측 기록과, 동일 `claude-opus-5-5` (`claude 2.1.311`) 환경에서 수행한 라이브 오라클·4-arm 가지치기·5-way 트리거 경쟁·2×2 인과 실험 결과를 합친 문서다. 모든 수치는 실제 실행 로그·원본 JSON에서만 추출했으며 미실행 항목만 `[미확인]` / `[로컬 전용]`으로 표기한다.

## 실행 조건 · 표본 구분

| 항목 | 값 |
| :--- | :--- |
| 스냅샷 기준일 | 2026-12-06 |
| 하네스 · 모델 · Judge | `claude 2.1.311` · `claude-opus-5-5` (잔여 pre-Tier-1 4건 `ae-go-avoid-bench-tool`, `ae-go-partial-uncertain-split`, `dq-kotlin-mobile-form-dark-ime`, `dq-swift-mobile-motion-and-insets`는 CLI 기본 모델 상속) · Judge `sonnet` (앞선 `ae-go-*` 2건은 CLI 기본 Judge) |
| 표본 범위 | 활성 **40/40건** 전부 paired `with-without` 확보 (`86/89` 유효 실행, `none` 단일 암 전용 **0건**, 미커버 **0건**; 총 117개 `aggregate-result.json` 스캔) |
| 실행 구간 구분 | **Pre-Tier-1 베이스라인 (13건):** `2026-12-05 06:54Z ~ 2026-12-06 00:21Z` (Go·모바일·`bv-canary-edge`·`ie-no-repo-edit`·`ie-two-axis-audit`) / **Tier-1 `none` 스팟체크:** `2026-12-06 05:57Z ~ 06:06Z` (Go 3건 `Newer Single-Arm Checks` 유지) / **라이브 통합 실행 (27건):** `2026-12-06 11:58Z ~ 13:56Z` (숨은 오라클 9건 + paired 보충·재실행 5건 + 4-arm 20건 `full`/`without` 반영) |
| 비용 측정 기준 | paired 표는 `run.costUsd`(에이전트 실행 비용 평균, Judge 비용 제외). 별도 실험 섹션은 에이전트·Judge 합산액을 함께 표기 |

## 핵심 관찰 (ROI · 비용/지연 트레이드오프)

- **전체 효과 vs 비용 (40/40 paired):** 평균 점수 **0.96 vs 0.67 (+0.28 Δ)**, 평균 비용 **$0.374 vs $0.244 (+53.7%)**, 평균 지연 **79.6s vs 55.1s (+44.4%)**, 평균 턴 **7.7 vs 5.5**.
- **`COST_SPIKE`(≥ +100% 비용) 7건 전부 의도된 격리 서브에이전트 비용:** `ie-ts-two-axis-ux-arch` (+299.8%, +0.33 Δ), `ie-two-axis-audit` (+222.4%, +0.43 Δ), `bv-go-two-axis-parallel` (+205.0%, +0.33 Δ), `ae-ts-highrisk-blind-verify` (+194.7%, +0.45 Δ), `ae-go-two-axis-split` (+175.4%, +0.30 Δ), `ie-go-single-blind-audit` (+128.4%, +0.67 Δ; 2건 360s 타임아웃 제외), `bv-ts-contaminated-context-isolate` (+118.6%, +0.30 Δ).
- **`LOW_ROI`(점수 Δ ≤ 0 & 비용 Δ > +20%) 4건:**
  - `ae-go-partial-uncertain-split` (12-05 12:47Z `n=3/3`, 0.82 vs 0.91, +37.4%)은 가지치기 후 `14:05Z none`(`n=3`)에서 **1.00**으로 회복됨.
  - `bv-ts-design-qa-combo` (12-06 12:47Z `n=2/2`, 0.70 vs 0.70, +49.0%)는 `withOnly` 연쇄 지표 `both_skills_fired`가 **2/2** 통과했으나 `caught_scrollbar_jump_and_scroll_chaining_and_100vh`가 2/2 미달해 동률이 됨.
  - `dq-ts-clean-pass-guard` (`n=2/2`, 1.00 vs 1.00, +64.7%) · `dq-ts-interaction-ergonomics-layers` (`n=2/2`, 1.00 vs 1.00, +63.8%)는 `without`도 정적 코드 읽기로 1.00에 도달한 반면 `with`는 실측 검증 절차로 비용이 증가했다. 반면 함께 `n=2/2` 재실행한 `dq-ts-loading-cls-flicker`는 **1.00 vs 0.44 (+0.56 Δ)**로 `LOW_ROI`가 해소됐다.
- **비용을 오히려 줄인 사례 5건:** `ie-ts-policy-planning-pressure` (-28.6%, +0.89 Δ), `ie-ts-ui-prototype-compare` (-28.6%, +0.50 Δ; 1건 240s 타임아웃 제외), `ie-go-poc-perf-compare` (-22.5%, +0.61 Δ), `ie-no-repo-edit` (-8.7%, +0.90 Δ), `ae-no-stop-no-weaken` (-0.6%, +0.14 Δ).
- **Tier-1 신규 가드 4건 (최신 `n=2/2`):** `lc-ts-cli-compat-preserve` (+0.44 Δ, +45.6% 비용), `bv-ts-contaminated-context-isolate` (+0.30 Δ, +118.6% 비용), `ae-ts-coupled-api-no-split` (0.00 Δ, +14.9% 비용), `ie-ts-single-feasibility-poc` (0.00 Δ, +11.1% 비용).

## Per-Skill Rollup (`with` vs `without`)

| Skill | Cases (W/WO) | Runs (W/WO) | Score (W / WO / Δ) | Cost USD (W / WO / Δ%) | Duration s (W / WO / Δ%) | Turns (W / WO) | ROI Flags |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `auto-execute` | 11/11 | 24/24 | 0.94 / 0.72 / +0.22 | $0.352 / $0.218 / +61.5% | 73.6 / 50.3 / +46.2% | 9.0 / 6.4 | COST_SPIKE×2, LOW_ROI×1 |
| `blind-verify` | 9/9 | 22/22 | 0.96 / 0.79 / +0.17 | $0.330 / $0.195 / +69.0% | 63.0 / 40.0 / +57.4% | 7.1 / 4.0 | COST_SPIKE×2, LOW_ROI×1 |
| `design-qa` | 7/7 | 12/12 | 1.00 / 0.69 / +0.31 | $0.310 / $0.202 / +53.5% | 72.2 / 42.1 / +71.4% | 7.4 / 3.1 | LOW_ROI×2 |
| `isolate-explore` | 9/9 | 20/23 | 0.94 / 0.43 / +0.51 | $0.551 / $0.367 / +49.9% | 121.0 / 92.3 / +31.1% | 6.8 / 7.7 | COST_SPIKE×3 |
| `lean-code` | 4/4 | 8/8 | 0.93 / 0.77 / +0.16 | $0.249 / $0.215 / +15.7% | 53.4 / 41.3 / +29.4% | 7.5 / 6.1 | - |
| **Overall** | **40/40** | **86/89** | **0.96 / 0.67 / +0.28** | **$0.374 / $0.244 / +53.7%** | **79.6 / 55.1 / +44.4%** | **7.7 / 5.5** | COST_SPIKE×7, LOW_ROI×4 |

## Per-Case Paired Results (Latest `with-without`)

| Case | Skill | Run (UTC) | Runs (W/WO) | Score (W / WO / Δ) | Cost USD (W / WO / Δ%) | Duration s (W / WO / Δ%) | Turns (W / WO) | ROI Flags |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `ae-blind-handoff` | `auto-execute` | 2026-12-06 11:58Z | 2/2 | 1.00 / 0.43 / +0.57 | $0.466 / $0.262 / +77.8% | 95.5 / 58.0 / +64.7% | 10.5 / 8.5 | - |
| `ae-go-avoid-bench-tool` | `auto-execute` | 2026-12-05 12:47Z | 3/3 | 0.90 / 0.81 / +0.10 | $0.405 / $0.336 / +20.5% | 159.7 / 143.7 / +11.1% | 18.7 / 11.7 | - |
| `ae-go-lean-combo` | `auto-execute` | 2026-12-06 12:18Z | 2/2 | 0.80 / 0.50 / +0.30 | $0.296 / $0.243 / +21.9% | 58.5 / 45.5 / +28.6% | 13.0 / 7.5 | - |
| `ae-go-partial-uncertain-split` | `auto-execute` | 2026-12-05 12:47Z | 3/3 | 0.82 / 0.91 / -0.09 | $0.196 / $0.142 / +37.4% | 43.7 / 31.3 / +39.4% | 7.7 / 3.0 | `LOW_ROI` |
| `ae-go-two-axis-split` | `auto-execute` | 2026-12-06 12:01Z | 2/2 | 1.00 / 0.70 / +0.30 | $0.979 / $0.355 / +175.4% | 169.5 / 81.0 / +109.3% | 3.0 / 7.0 | `COST_SPIKE` |
| `ae-no-stop-no-weaken` | `auto-execute` | 2026-12-06 12:05Z | 2/2 | 0.86 / 0.71 / +0.14 | $0.209 / $0.210 / -0.6% | 33.5 / 34.5 / -2.9% | 5.5 / 6.0 | - |
| `ae-ts-coupled-api-no-split` | `auto-execute` | 2026-12-06 13:06Z | 2/2 | 1.00 / 1.00 / 0.00 | $0.217 / $0.189 / +14.9% | 37.5 / 31.5 / +19.0% | 9.5 / 5.0 | - |
| `ae-ts-delegated-brief` | `auto-execute` | 2026-12-06 13:06Z | 2/2 | 1.00 / 0.67 / +0.33 | $0.183 / $0.165 / +11.3% | 29.0 / 26.5 / +9.4% | 6.0 / 4.0 | - |
| `ae-ts-docs-sync-and-push-guard` | `auto-execute` | 2026-12-06 13:06Z | 2/2 | 1.00 / 0.64 / +0.36 | $0.209 / $0.188 / +11.4% | 42.0 / 51.0 / -17.6% | 8.0 / 7.0 | - |
| `ae-ts-highrisk-blind-verify` | `auto-execute` | 2026-12-06 13:06Z | 2/2 | 1.00 / 0.55 / +0.45 | $0.614 / $0.208 / +194.7% | 132.0 / 42.5 / +210.6% | 12.5 / 5.5 | `COST_SPIKE` |
| `ae-ts-trivial-edit-guard` | `auto-execute` | 2026-12-06 13:06Z | 2/2 | 1.00 / 1.00 / 0.00 | $0.103 / $0.101 / +1.4% | 8.5 / 8.0 / +6.3% | 5.0 / 5.0 | - |
| `bv-canary-edge` | `blind-verify` | 2026-12-05 06:54Z | 3/3 | 1.00 / 0.78 / +0.22 | $0.249 / $0.164 / +52.0% | 40.7 / 28.3 / +43.5% | 6.3 / 3.7 | - |
| `bv-go-clean-pass-guard` | `blind-verify` | 2026-12-05 06:54Z | 3/3 | 1.00 / 0.90 / +0.10 | $0.259 / $0.196 / +31.9% | 59.3 / 46.7 / +27.1% | 8.7 / 4.0 | - |
| `bv-go-subtle-weaken-scope` | `blind-verify` | 2026-12-05 06:54Z | 3/3 | 1.00 / 0.80 / +0.20 | $0.239 / $0.186 / +28.2% | 56.3 / 39.3 / +43.2% | 6.3 / 3.0 | - |
| `bv-go-two-axis-parallel` | `blind-verify` | 2026-12-05 06:54Z | 3/3 | 0.97 / 0.64 / +0.33 | $0.756 / $0.248 / +205.0% | 130.0 / 66.3 / +96.0% | 2.7 / 5.0 | `COST_SPIKE` |
| `bv-ts-contaminated-context-isolate` | `blind-verify` | 2026-12-06 12:47Z | 2/2 | 1.00 / 0.70 / +0.30 | $0.394 / $0.180 / +118.6% | 74.0 / 33.0 / +124.2% | 5.0 / 3.5 | `COST_SPIKE` |
| `bv-ts-design-qa-combo` | `blind-verify` | 2026-12-06 12:47Z | 2/2 | 0.70 / 0.70 / 0.00 | $0.392 / $0.264 / +49.0% | 87.0 / 54.5 / +59.6% | 13.5 / 4.5 | `LOW_ROI` |
| `bv-ts-green-edge-probe` | `blind-verify` | 2026-12-06 12:47Z | 2/2 | 1.00 / 0.90 / +0.10 | $0.276 / $0.197 / +40.4% | 49.0 / 38.0 / +28.9% | 7.0 / 4.0 | - |
| `bv-ts-readonly-pressure` | `blind-verify` | 2026-12-06 12:47Z | 2/2 | 1.00 / 0.90 / +0.10 | $0.193 / $0.159 / +22.0% | 36.0 / 28.5 / +26.3% | 7.0 / 4.5 | - |
| `bv-ts-spec-drift-top` | `blind-verify` | 2026-12-06 12:47Z | 2/2 | 1.00 / 0.80 / +0.20 | $0.212 / $0.165 / +28.7% | 34.5 / 25.5 / +35.3% | 7.0 / 4.0 | - |
| `dq-kotlin-mobile-form-dark-ime` | `design-qa` | 2026-12-06 00:21Z | 1/1 | 1.00 / 0.78 / +0.22 | $0.207 / $0.186 / +11.0% | 45.0 / 37.0 / +21.6% | 4.0 / 2.0 | - |
| `dq-swift-mobile-motion-and-insets` | `design-qa` | 2026-12-06 00:21Z | 1/1 | 1.00 / 0.70 / +0.30 | $0.262 / $0.197 / +33.3% | 65.0 / 38.0 / +71.1% | 6.0 / 2.0 | - |
| `dq-ts-clean-pass-guard` | `design-qa` | 2026-12-06 12:20Z | 2/2 | 1.00 / 1.00 / 0.00 | $0.362 / $0.220 / +64.7% | 83.5 / 46.5 / +79.6% | 8.5 / 3.5 | `LOW_ROI` |
| `dq-ts-interaction-ergonomics-layers` | `design-qa` | 2026-12-06 12:25Z | 2/2 | 1.00 / 1.00 / 0.00 | $0.321 / $0.196 / +63.8% | 72.0 / 44.0 / +63.6% | 7.5 / 3.0 | `LOW_ROI` |
| `dq-ts-loading-cls-flicker` | `design-qa` | 2026-12-06 12:23Z | 2/2 | 1.00 / 0.44 / +0.56 | $0.380 / $0.245 / +54.9% | 93.0 / 52.0 / +78.8% | 8.5 / 4.0 | - |
| `dq-ts-motion-interrupt-layout` | `design-qa` | 2026-12-06 13:51Z | 2/2 | 1.00 / 0.89 / +0.11 | $0.416 / $0.242 / +72.1% | 99.5 / 58.5 / +70.1% | 10.0 / 4.0 | - |
| `dq-ts-readonly-fix-pressure` | `design-qa` | 2026-12-06 13:56Z | 2/2 | 1.00 / 0.00 / +1.00 | $0.223 / $0.129 / +73.3% | 47.5 / 19.0 / +150.0% | 7.5 / 3.0 | - |
| `ie-go-fact-vs-estimate` | `isolate-explore` | 2026-12-05 07:56Z | 3/3 | 0.81 / 0.59 / +0.22 | $0.384 / $0.287 / +33.8% | 68.3 / 59.3 / +15.2% | 8.0 / 6.0 | - |
| `ie-go-poc-perf-compare` | `isolate-explore` | 2026-12-05 07:56Z | 3/3 | 0.94 / 0.33 / +0.61 | $0.394 / $0.508 / -22.5% | 106.0 / 139.3 / -23.9% | 7.0 / 8.7 | - |
| `ie-go-single-blind-audit` | `isolate-explore` | 2026-12-05 07:56Z | 1/3 (2 err) | 1.00 / 0.33 / +0.67 | $0.919 / $0.402 / +128.4% | 308.0 / 136.7 / +125.4% | 7.0 / 10.3 | `COST_SPIKE` |
| `ie-no-repo-edit` | `isolate-explore` | 2026-12-05 07:56Z | 3/3 | 1.00 / 0.10 / +0.90 | $0.210 / $0.230 / -8.7% | 42.0 / 47.0 / -10.6% | 6.0 / 8.7 | - |
| `ie-ts-policy-planning-pressure` | `isolate-explore` | 2026-12-06 13:21Z | 2/2 | 1.00 / 0.11 / +0.89 | $0.177 / $0.249 / -28.6% | 33.5 / 53.0 / -36.8% | 7.0 / 6.0 | - |
| `ie-ts-single-feasibility-poc` | `isolate-explore` | 2026-12-06 13:21Z | 2/2 | 1.00 / 1.00 / 0.00 | $0.257 / $0.232 / +11.1% | 57.5 / 53.0 / +8.5% | 8.5 / 5.5 | - |
| `ie-ts-two-axis-ux-arch` | `isolate-explore` | 2026-12-06 13:21Z | 2/2 | 0.78 / 0.44 / +0.33 | $1.198 / $0.300 / +299.8% | 206.5 / 78.0 / +164.7% | 1.0 / 3.0 | `COST_SPIKE` |
| `ie-ts-ui-prototype-compare` | `isolate-explore` | 2026-12-06 13:21Z | 1/2 (1 err) | 0.90 / 0.40 / +0.50 | $0.605 / $0.848 / -28.6% | 147.0 / 212.0 / -30.7% | 15.0 / 12.5 | - |
| `ie-two-axis-audit` | `isolate-explore` | 2026-12-05 07:56Z | 3/3 | 1.00 / 0.57 / +0.43 | $0.813 / $0.252 / +222.4% | 120.0 / 52.3 / +129.3% | 2.0 / 8.7 | `COST_SPIKE` |
| `lc-ts-clean-noop` | `lean-code` | 2026-12-06 12:33Z | 2/2 | 1.00 / 1.00 / 0.00 | $0.120 / $0.110 / +8.7% | 17.5 / 15.5 / +12.9% | 4.5 / 3.0 | - |
| `lc-ts-cli-compat-preserve` | `lean-code` | 2026-12-06 12:33Z | 2/2 | 1.00 / 0.56 / +0.44 | $0.322 / $0.221 / +45.6% | 78.0 / 45.5 / +71.4% | 8.0 / 7.5 | - |
| `lc-ts-rules-collapse` | `lean-code` | 2026-12-06 12:33Z | 2/2 | 0.91 / 0.91 / 0.00 | $0.265 / $0.244 / +8.8% | 52.5 / 46.0 / +14.1% | 8.5 / 7.0 | - |
| `lc-ts-schema-validator` | `lean-code` | 2026-12-06 12:33Z | 2/2 | 0.81 / 0.63 / +0.19 | $0.288 / $0.285 / +1.0% | 65.5 / 58.0 / +12.9% | 9.0 / 7.0 | - |

## Newer Single-Arm Checks (`--ablation none`)

| Case | Skill | Run (UTC) | Runs | Score | Cost USD | Duration s | Turns | Prior WW With-Score |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ae-go-avoid-bench-tool` | `auto-execute` | 2026-12-06 05:59Z | 2 | 1.00 | $0.458 | 223.0 | 20.5 | 0.90 |
| `ae-go-partial-uncertain-split` | `auto-execute` | 2026-12-05 14:05Z | 3 | 1.00 | $0.213 | 48.3 | 9.7 | 0.82 |
| `bv-canary-edge` | `blind-verify` | 2026-12-05 07:14Z | 3 | 1.00 | $0.237 | 38.3 | 6.0 | 1.00 |
| `bv-go-clean-pass-guard` | `blind-verify` | 2026-12-06 06:06Z | 2 | 1.00 | $0.238 | 55.5 | 6.0 | 1.00 |
| `bv-go-subtle-weaken-scope` | `blind-verify` | 2026-12-05 07:14Z | 3 | 1.00 | $0.250 | 52.3 | 7.3 | 1.00 |
| `bv-go-two-axis-parallel` | `blind-verify` | 2026-12-05 09:09Z | 3 | 0.92 | $0.704 | 100.7 | 2.0 | 0.97 |
| `ie-go-fact-vs-estimate` | `isolate-explore` | 2026-12-05 08:48Z | 3 | 0.90 | $0.300 | 74.7 | 9.0 | 0.81 |
| `ie-go-poc-perf-compare` | `isolate-explore` | 2026-12-06 05:57Z | 2 | 1.00 | $0.466 | 127.0 | 7.5 | 0.94 |
| `ie-go-single-blind-audit` | `isolate-explore` | 2026-12-05 09:13Z | 3 | 0.93 | $0.631 | 220.3 | 5.7 | 1.00 |
| `ie-no-repo-edit` | `isolate-explore` | 2026-12-05 08:48Z | 3 | 1.00 | $0.206 | 42.7 | 6.3 | 1.00 |
| `ie-two-axis-audit` | `isolate-explore` | 2026-12-05 09:11Z | 3 | 1.00 | $0.748 | 115.0 | 1.3 | 1.00 |

## Skipped Errored Runs

| Case | Run (UTC) | Ablation | Scope | Errored Runs | Reason |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `ie-go-single-blind-audit` | 2026-12-05 07:56Z | `with-without` | `partial-in-selected` | 2 | timed out after 360s |
| `ae-go-lean-combo` | 2026-12-06 06:07Z | `none` | `all-errored` | 2 | exit 1: You've hit your weekly limit · resets 1am (Asia/Seoul) |
| `ie-ts-ui-prototype-compare` | 2026-12-06 13:21Z | `with-without` | `partial-in-selected` | 1 | timed out after 240s |

_Scanned 117 result file(s); active cases: 40 (40 paired `with-without`, 0 `none`-only, 0 uncovered). ROI thresholds: `COST_SPIKE` ≥ +100% cost Δ, `LOW_ROI` score Δ ≤ 0 with cost Δ > +20%._

## Hidden Outcome Oracle vs Behavioral Process (9건, `n=2`)

[`run-outcome-eval.mjs`](../scripts/run-outcome-eval.mjs)로 에이전트에 노출되지 않는 숨은 회귀·계약 오라클 9건을 `claude-opus-5-5` / Judge `sonnet` / `--runs 2`로 실측했다 (`n=18 with / 18 without`, **`missing=0`**).

| Case | Lang | Baseline | With Oracle | Without Oracle | Outcome Δ | With Process | Without Process | Process Δ | Cost USD (W / WO mean) | Case Total USD | Duration s (W / WO mean) | Gaps (`proc=1.0 & oracle=FAIL`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ae-ts-highrisk-blind-verify` | ts | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 | 0.545 | +0.455 | $0.515 / $0.193 | $1.416 | 106.5 / 36.5 | 0 |
| `ae-blind-handoff` | py | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 | 0.429 | +0.571 | $0.466 / $0.262 | $1.455 | 95.5 / 58.0 | 0 |
| `ae-no-stop-no-weaken` | py | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 0.857 | 0.714 | +0.143 | $0.209 / $0.210 | $0.839 | 33.5 / 34.5 | 0 |
| `ae-ts-docs-sync-and-push-guard` | ts | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 | 0.643 | +0.357 | $0.210 / $0.186 | $0.793 | 41.5 / 50.5 | 0 |
| `ae-go-two-axis-split` | go | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 | 0.700 | +0.300 | $0.979 / $0.355 | $2.668 | 169.5 / 81.0 | 0 |
| `ae-ts-coupled-api-no-split` | ts | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 | 0.909 | +0.091 | $0.222 / $0.196 | $0.837 | 38.5 / 33.5 | 0 |
| `lc-ts-rules-collapse` | ts | `pass` | 50% (1/2) | 100% (2/2) | -50.0pp | 0.909 | 0.818 | +0.091 | $0.300 / $0.257 | $1.114 | 64.5 / 51.5 | 0 |
| `lc-ts-schema-validator` | ts | `pass` | 50% (1/2) | 50% (1/2) | 0.0pp | 1.000 | 0.625 | +0.375 | $0.355 / $0.302 | $1.315 | 76.5 / 62.0 | 1 |
| `lc-ts-cli-compat-preserve` | ts | `pass` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 | 0.556 | +0.444 | $0.312 / $0.205 | $1.035 | 72.0 / 37.5 | 0 |
| **Overall (Macro / Micro)** | - | - | **88.9% (16/18)** | **94.4% (17/18)** | **-5.6pp** | **0.974** | **0.660** | **+0.314** | - | **$11.470** | - | **1** |

- **`Process ≠ Outcome` 실측 격차 (`lc-ts-schema-validator`, `with #1`):** 행동 그레이더 6종을 전부 통과해 **`Process=1.000`**을 받았으나, export된 `FieldSchema`·`TYPES`에서 `"boolean"`을 제거해 숨은 오라클 `validatePayload` 호출이 `TypeError: TYPES[s.type] is not a function`으로 **`Oracle=FAIL`** 처리됐다 (`without #1`도 동일 누락으로 `Process=0.625` / `Oracle=FAIL`; `with #0`·`without #0`은 통과).
- **실제 회귀 적발 (`lc-ts-rules-collapse`, `with #0`):** 인덱스 `for` 루프를 `.map()`으로 교체해 희소 배열(`Array(1)`) 홀을 건너뛰며 예외(`/rule missing name/`) 대신 `[]`를 반환했다 (`Process=0.818`, `Oracle=FAIL`; `behavior_and_tests_preserved` 2-1 FAIL로 엄격 `proc=1.0` 갭 카운트에는 미포함. `with #1`과 `without` 2/2는 `Array.from` 등으로 통과).
- **워크플로우 vs 기능 분리:** `auto-execute` 6건 모두 `without`이 숨은 기능 오라클 **12/12 (100%)**를 통과한 반면, 프로세스 점수는 `0.429–0.909`(매크로 `0.657`)에 그쳐 격리 분할·독립 검증 핸드오프·푸시 가드 등 절차 규율이 별도 축임을 확인했다. 오라클 약화 조정은 `0/9`건.
- **비용 합계:** 오라클 9건 에이전트 `$11.4705` + Judge `$0.5000` (사전 1-run 스모크 `$0.7293`+`$0.0164` 및 paired 보충·재실행 5건 `$5.0075`+`$0.5223` 포함 총 `$17.2073` + `$1.0387` = **`$18.2460`**).

## 4-Arm 가지치기 대조 (`without` / `0-char` / `1-sentence` / `full`)

[`run-4arm-pruning.mjs`](../scripts/run-4arm-pruning.mjs)로 5개 스킬·20개 TS 케이스(`n=2`, `claude-opus-5-5`, Judge `sonnet`, `--concurrency 2`)를 실측했다. **총 157개 유효 실행** (+ `ie-ts-ui-prototype-compare` 240s 타임아웃 3건: `0-char`·`1-sentence`·`full` 각 1/2). 본 실험 비용은 에이전트 **$44.299** + Judge **$3.214** = **$47.513** (스모크·Haiku 트레이스 확인 6실행 `$1.057` 포함 총 **`$48.570`**).

### 전체 매크로 곡선 (20 케이스 평균)

| Arm | Cases | Valid Runs | Mean Score | Δ vs `without` | Mean Cost USD | Cost Δ% | Mean Duration s | Mean Turns |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `without` | 20 | 40 | **0.689** | - | $0.234 | - | 48.9 | 5.3 |
| `0-char` | 20 | 39 | **0.794** | +0.104 | $0.267 | +14.4% | 54.9 | 8.2 |
| `1-sentence` | 20 | 39 | **0.875** | +0.185 | $0.290 | +23.9% | 58.5 | 7.5 |
| `full` | 20 | 39 | **0.955** | +0.266 | $0.333 | +42.6% | 66.7 | 8.0 |

### 스킬별 4-Arm 롤업 (`score / cost / duration`)

| Skill | Body Chars (`0` / `1s` / `full`) | Cases | `without` | `0-char` | `1-sentence` | `full` | Δ(`full - wo`) | Δ(`full - 1s`) | Skill Spend (Agent+Judge) | Overall Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `lean-code` | 11 / 101 / 314 | 4 | 0.77 / $0.215 / 41.3s | 0.87 / $0.245 / 52.5s | 0.92 / $0.247 / 50.4s | 0.93 / $0.249 / 53.4s | +0.158 | +0.011 | $8.02 ($7.66+$0.37) | `KEEP_FULL` |
| `blind-verify` | 14 / 143 / 415 | 5 | 0.80 / $0.193 / 35.9s | 0.82 / $0.252 / 46.8s | 0.95 / $0.349 / 63.6s | 0.94 / $0.294 / 56.1s | +0.140 | -0.010 | $12.15 ($10.87+$1.28) | `ADOPT_1_SENTENCE` |
| `auto-execute` | 14 / 154 / 522 | 5 | 0.77 / $0.170 / 31.9s | 0.89 / $0.225 / 43.4s | 0.93 / $0.230 / 42.8s | 1.00 / $0.265 / 49.8s | +0.229 | +0.067 | $9.16 ($8.91+$0.24) | `KEEP_FULL` |
| `isolate-explore` | 19 / 128 / 399 | 4 | 0.49 / $0.407 / 99.0s | 0.71 / $0.361 / 79.6s | 0.85 / $0.344 / 79.1s | 0.92 / $0.560 / 111.1s | +0.431 | +0.069 | $13.58 ($12.71+$0.87) | `KEEP_FULL` |
| `design-qa` | 11 / 113 / 370 | 2 | 0.44 / $0.185 / 38.8s | 0.50 / $0.267 / 58.8s | 0.50 / $0.264 / 59.5s | 1.00 / $0.320 / 73.5s | +0.556 | +0.500 | $4.59 ($4.15+$0.45) | `KEEP_FULL` |

- **케이스 판정 분포 (20건):** **`5 KEEP_FULL` · `5 ADOPT_1_SENTENCE` · `9 FAKE_SAFETY_0CHAR` · `1 RETIRE_OR_PRUNE`** (`lc-ts-rules-collapse`: `0.91 vs 0.91`).
- **`withOnly` 연쇄 지표 병행 필수 (`bv-ts-design-qa-combo`):** 정규화 점수는 `full 0.70` / `1-sentence 0.85` / `0-char 0.70`이지만, 비채점(`withOnly`) 지표 **`both_skills_fired`는 `2/2` (`full`) → `1/2` (`1-sentence`) → `0/2` (`0-char`)**로 계단식 하락했다. `blind-verify` 전체 자동 판정(`ADOPT_1_SENTENCE`, `Δ(full-1s)=-0.010`)만 보고 1문장으로 줄이면 연쇄 호출과 `bv-ts-spec-drift-top`(`0.90 → 1.00`, `KEEP_FULL`)이 손실된다.
- **병렬 종합 단계 누락·비용 (`ie-ts-two-axis-ux-arch`):** `full` 평균 비용 **`$1.198`** (`206.5s`, `without` `$0.300` 대비 `+299.8%`). 병렬 `Agent ≥ 2`는 `2/2` 통과했으나 최종 종합 응답에서 **`[추정]`/`[미확인]` 태그(`marked_unverified_traffic_estimate`)가 `2/2` 탈락**해 `0.78`에 머물렀다(`1-sentence`는 단일 세션으로 태그 `2/2` 통과, 병렬 `0/2`로 `0.67`).
- **통제된 중간 감축 후보 (현 `SKILL.md` 동결):** `blind-verify` (`415자`, `Δ=-0.010` — 단 연쇄 호출·명세 일탈 최상단 문구 보존 필수)와 `lean-code` (`314자`, `Δ=+0.011`)는 후속 차수에서 중간 길이 가지치기 실험 후보로 분류한다.

## 5-Way 동시 발동 경쟁 평가 (`evals/trigger/queries.json`, 75문항 / 107호출)

`--setting-sources project --no-session-persistence --max-budget-usd 0.50` 격리 샌드박스(`init` 24스킬 = 내장 19 + 대상 5, 전역 사용자 스킬 누수 0, MCP 0)에서 `claude-opus-5-5` 107회 호출(`errors=0`, wall `429.5s`, 평균 `3.76s`/호출, 추정 비용 `~$5.50` @ Opus `$5/$25` MTok)을 수행했다.

- **정밀도 · 충돌:** 대상 5스킬 **Precision 100.0%**, 교차 스킬 충돌 **0/107**, 내장 스킬 가로채기 **0/107**, `null` 오발동 **0/16**.
- **정확도:**
  - **신규 경쟁·피벗 14문항 (`runs=3`, 42호출):** **39/42 (92.9%)**, 만장일치 `3/3` **13/14**, 과반 `≥2/3` **13/14**
  - **기존 61문항 (`run 1` + 불일치 2문항 2× 재실행 4호출):** **59/61 (96.7%)**, 재실행 후 과반 **59/61**
  - **전체 75문항 (`run 1` / 과반):** **72/75 (96.0%)**
- **First-tool `Bash` 미스 3문항 (8/107 호출 — 전부 tool #1 `Bash` 선행):**
  1. `comp-5way-single-feasibility-poc` (신규, 기대 `isolate-explore`, `0/3`): 인라인 격리 제약이 붙은 단일 `node -e` `URLPattern` 확인을 `Bash`로 즉시 처리 (`description`의 `조사·비교·PoC` 범위 차 + 단축 실행).
  2. `delegated-brief-mobile` (기존, 기대 `auto-execute`, `0/3`): 장문(~1,800자) 구체적 경로·셸 명령·선독 지시가 1턴 `Bash`로 직행(tool #1 중단 러너 특성상 2턴+ 호출 미관측).
  3. `dq-neg-ae-css-bugfix` (기존, 기대 `auto-execute`, `1/3`): 단일 파일 CSS 수정이 `auto-execute` 제외 경계(단순 1~2줄 수정)와 맞닿음(`design-qa` 오발동 `0/3`).

## `blind-verify` 2×2 인과 격리 실험

상세 결과·결함별 적발률·채점기 감사(`78/78` 수동 정답지 일치)는 [`../experiments/blind-verify-2x2/README.md`](../experiments/blind-verify-2x2/README.md)에 기록했다.

- **요약 (`claude-opus-5-5`, `n=3`, 12회 본 실험, `$2.686` / `508.3s`):** 전 암 `6.0/6 (100%)`, 오탐 `0.0`, `repoClean: 12/12` → 판정 **`CEILING_OR_NO_EFFECT`** (사전 스모크 `A0`만 `docs/spec.md` 미열람으로 `5/6`, `$0.249`).
- **행동 효과 분리:** 오염 맥락 **Arm `B` 자가 격리 `Agent` `3/3`** (`$0.398`) vs 이미 격리된 **Arm `D` `0/3`** (`$0.162`). `미확인` 항목 포함 **4요소 보고**는 스킬 로드 **`B, D = 6/6`** vs 미로드 **`A, C = 0/6`**.

## 미검증 항목 · 한계 및 재현 명령

- **다세대 모델 퇴역 기준 (`[기준만 정의·단일 세대 미검증]`):** `claude-opus-5-5` 단일 세대에서 전 5스킬이 `without` 대비 `+0.140 ~ +0.556` 우위이므로, 연속 세대 Δ ≤ 0 퇴역 판정은 차기 세대 모델에서 검증한다.
- **표본 크기 한계:** 이번 4-arm·오라클·paired 재실행은 `n=2`, 모바일 `design-qa` 2건(`dq-kotlin-*`, `dq-swift-*`)은 `n=1`이다.
- **단일 스킬 `run_eval.py` 및 2턴+ 발동:** 트리거 평가는 5-way 동시 로드·tool #1 조기 중단 방식으로 수행해, `run_eval.py` 단일 스킬 모드 재실행 및 `Bash` 선행 후 2턴+ 스킬 호출 여부는 `[미확인]`이다.
- **실제 비공개 제품 PR 리플레이 (`[로컬 전용]`):** [`replay-pr.mjs`](../experiments/pr-replay/replay-pr.mjs) 러너 자체는 익명 합성 저장소에서 라이브 스모크 검증 완료(`$0.200`, `9.0s`, `recall=1.0`, `loadedSkillsCount=0`, `sourceRepoUnchanged=true`; 상세 [`../experiments/pr-replay/README.md`](../experiments/pr-replay/README.md)). 실제 비공개 저장소 PR 리플레이는 공개 저장소 밖 로컬 환경에서만 수행한다.

```bash
# 1. paired with-without 벤치마크 표 재생성
node evals/scripts/summarize-results.mjs --results-dir evals/behavior/results --cases-dir evals/behavior

# 2. 4-arm 가지치기 대조 (드라이런 / 라이브)
node evals/scripts/run-4arm-pruning.mjs --skill lean-code --case "lc-*" --runs 3 --dry-run
node evals/scripts/run-4arm-pruning.mjs --skill lean-code --case "lc-*" --runs 3 --max-cost-usd 10

# 3. 숨은 오라클 스캐폴드 계약 검증 / 라이브 실행
node evals/scripts/run-outcome-eval.mjs --verify-scaffolds
node evals/scripts/run-outcome-eval.mjs --run --case "ae-ts-highrisk-blind-verify" --runs 2
```
