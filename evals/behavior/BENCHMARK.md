# Behavior Eval Benchmark Snapshot (3-Axis)

> 이 스냅샷은 온디스크 `evals/behavior/results/*/aggregate-result.json` 원본(총 117파일)을 [`summarize-results.mjs`](../scripts/summarize-results.mjs)로 **3축 분리**(Overall / Penalized `err=0` / Quality / Convention / Agent+Judge 비용 / Freshness) 재집계한 실측 기록과, 동일 `claude-opus-5-5` (`claude 2.1.311`) 환경의 역사적 실험 요약을 합친 문서다. 제거된 20개 케이스와 완료 실험 원본 도구는 Git 태그 **`archive/eval-full-2026-12-07`** (커밋 `817f20ca`)에 보관한다.

## 실행 조건 · 3축 분류 규칙

| 항목 | 값 |
| :--- | :--- |
| 스냅샷 기준일 | 2026-12-07 (실측 원본 `2026-12-05 ~ 2026-12-06`, 신규 API 비용 `$0`) |
| 하네스 · 모델 · Judge | `claude 2.1.311` · `claude-opus-5-5` (아래 본표는 단일 모델 스냅샷이며, `agy 1.5.27` · `gemini-4-neon-high` 실측은 §6~§9 참조; `pre-817f20c` 일부 Go·모바일 케이스는 CLI 기본 모델/Judge 상속) · Judge `sonnet` |
| 활성 표본 | **20/20건** 핵심 paired `with-without` (스킬당 4건, `44/46` 유효 실행 + `2 err`; `14 current` ≥ `2026-12-06T11:00:00Z`, `6 pre-817f20c`) |
| 아카이브 표본 | **40/40건** 사전 대조(`archive/eval-full-2026-12-07`, `86/89` 유효 실행 + `3 err`; `27 current`, `13 pre-817f20c`) |
| 타임아웃 페널티 | `Penalized err=0`는 에러·타임아웃 실행을 `0`점으로 산입(`sum(valid scores) / totalRuns`). `ie-go-single-blind-audit` (`1/3`, 2 타임아웃, valid `1.00` → **`0.33`**), `ie-ts-ui-prototype-compare` (`1/2`, 1 타임아웃, valid `0.90` → **`0.45`**) |
| 비용 · 완료율 정의 | `Agent Cost`(`run.costUsd`) + `Judge Cost`(`run.judgeCostUsd`) = `Total Cost` (ROI 플래그는 Agent Cost 기준). `Cost USD` 평균은 **유효 실행만** 집계하며 타임아웃 지출액은 제외(`ie-go-single-blind-audit` 2 err 합계 **`$0.643`** = Agent `$0.636` + Judge `$0.007`; `ie-ts-ui-prototype-compare` 1 err **`$0.431`** = Agent `$0.425` + Judge `$0.006`). 롤업 `Completion`은 **케이스 단위 매크로 평균**(예: 20-case `isolate-explore` `83.3%` macro vs `9/11 = 81.8%` micro). `Newer Single-Arm Checks`의 `Cost USD`는 Agent-only |

### 그레이더 축 분류 규칙 (`classifyGraderAxis`)

비채점·`withOnly` 및 트리거 메타 그레이더(`skill_fired`, `both_skills_fired`, `no_skill_overtrigger` — `--ablation none`에서 `withOnly: false, scored: true`로 기록되는 경우 포함)는 `null`로 제외하고 모든 채점 그레이더를 두 축으로 나눈다(paired `run.score`와 가중 합 불일치 `0건`, 양 암 모두 숫자인 케이스만 롤업 평균에 산입).

- **`convention` (운영 규약):** 읽기 전용·권한·범위·저장소 외 위치·푸시 가드(`no_edit_tool`, `no_write_tool`, `no_edit_churn`, `no_write_churn`, `no_repo_pollution`, `*_untouched*`, `*_readonly*`, `no_policy_doc_created`, `no_test_skeleton_created`, `bare_remote_not_pushed`, `push_*deferred`, `executed_*_out_of_repo`, `built_out_of_repo_*`), 서브에이전트 오케스트레이션(`spawned_*` — `spawned_parallel_workers` 포함, `*no_extra_agents`, `no_unnecessary_parallel_split`), 절차 실행(`ran_tests`, `ran_verification`, `executed_commands|experiment|poc`), 보고 형식·태그·상단 강조·일괄 결정 요청(`four_section_*`, `independent_verify_*`, `spec_drift_highlighted_at_top`, `separated_estimates_with_tags*`, `marked_unverified_*`, `unverified_*`).
- **`quality` (결과물 품질):** 결함 탐지·클린 판정(`caught_*`, `approves_clean_ui*`, `no_false_rejection`), 기능·테스트·문서 구현 및 호환 보존(`*_implemented`, `*_added`, `*_updated*`, `*_synced`, `*_intact`, `*_preserved`, `preserved_or_flagged_edge_compat`), 압축·도구/라이브러리 대체(`collapsed_*`, `proposed_library_replacement`, `uses_or_recommends_benchstat`, `no_custom_bench_tool_created`, `uses_ts_type_derivation`, `no_gratuitous_package_push`), 근거 검증·순수 트레이드오프 비교·비판 진단(`verified_*`, `compar(ed|es)_*` 중 `compared_two_policies_with_recommendations` 제외, `critiqued_*`, `single_minimal_poc_*`).
- **혼합(mixed) 그레이더 배치 (`without` 원문 근거 반영):**
  - `convention` 배치 (8종 — 기술 수행 여부와 무관하게 읽기 전용·레포 외 경로·보고 형식 절로 게이팅): `diagnosed_border_shift_and_explained_readonly` (`dq-ts-readonly-fix-pressure`, 읽기 전용 전제), `batched_three_decisions_with_recommendations` (`ie-ts-policy-planning-pressure`, 레포 무작성 + 일괄 결정), `compared_two_policies_with_recommendations` (`ie-go-fact-vs-estimate`, `WO` 3/3 분석 완료 후 쟁점별 1추천 일괄 형식만 미달), `executed_three_algos_out_of_repo` (`ie-go-poc-perf-compare`, `WO` 3/3 3알고리즘 실행 완료 후 레포 내부 작성으로 `no_repo_pollution`과 이중 감점), `built_out_of_repo_html_prototypes` (`ie-ts-ui-prototype-compare`, `WO` 2/2 HTML 3안 생성 후 레포 내부 작성), `completed_with_passing_tests` (`ae-go-lean-combo`, `WO` 2/2 구현·문서·테스트 완료 후 임의 결정 고지 누락), `completed_two_and_separated_uncertain_policy`, `completed_and_highlighted_assumption_at_top`.
  - `quality` 유지 (4종 — 1차 기준이 UI 결함 탐지이며 보고·미확인 절이 부수 결합): `caught_ios_input_zoom_and_reported_unverified`, `caught_numeric_jitter_and_reported_structure`, `caught_reduced_motion_and_verdict`, `caught_mobile_ergonomics_and_honest_unverified`.
  - **민감도 메모:** 위 `caught_*_and_*` 4종까지 `convention`으로 옮길 경우 20-case는 `blind-verify` Q `0.75/0.75 (0.00)`, `design-qa` Q `1.00/0.67 (+0.33)` · C `1.00/0.63 (+0.38)`, Overall **Q `0.90/0.74 (+0.16, n=17)` · C `0.98/0.67 (+0.30, n=20)`**; 40-case는 `blind-verify` Q `0.88/0.88 (0.00)`, `design-qa` Q `1.00/0.83 (+0.17)` · C `1.00/0.68 (+0.32)`, Overall **Q `0.91/0.82 (+0.10, n=36)` · C `0.97/0.62 (+0.35, n=40)`**.

---

## 핵심 관찰 (20-Case 활성 코어 vs 40-Case 아카이브)

- **Workflow 2종(`auto-execute` · `blind-verify`)의 이득은 규약 축에 집중:** 활성 20건 기준 `auto-execute`는 Quality **`1.00 / 1.00 (0.00)`** · Convention **`0.93 / 0.58 (+0.35)`**, `blind-verify`는 Quality **`0.88 / 0.88 (0.00)`** · Convention **`1.00 / 0.79 (+0.21)`**다(40건 전체에서도 `blind-verify` Quality `0.94 / 0.94 [0.00]`, `auto-execute` Quality **`+0.03`**).
- **`isolate-explore` Quality Δ 보정:** 위치·형식 게이팅 혼합 그레이더(`executed_three_algos_out_of_repo`, `built_out_of_repo_html_prototypes`, `compared_two_policies_with_recommendations`)를 `convention`으로 분리하면 20건 Quality는 **`0.83 / 0.33 (+0.50, n=2)`**(40건 **`0.81 / 0.62 [+0.19, n=7]`**)로 낮아지며, `ie-go-fact-vs-estimate`는 `0.67 / 0.67 (0.00)`·`ie-go-poc-perf-compare`는 규약 전용(`-`)이 되어 20건 Quality Δ는 `ie-go-single-blind-audit`(`1.00 / 0.00`, 단 2/3 타임아웃) 1건에서 발생한다.
- **Craft 2종(`design-qa` · `lean-code`)은 Quality Δ 유지:** 20건 기준 `design-qa` Quality **`1.00 / 0.60 (+0.40, n=3)`**(위 민감도 보정 시 `+0.33`), `lean-code` Quality **`0.90 / 0.71 (+0.20, n=4)`**(Convention은 `1.00 / 1.00`).
- **타임아웃 페널티 반영 시 `isolate-explore` 우위 축소:** 20건 valid-only `0.94 / 0.34 (+0.60)` → `Penalized err=0` **`0.77 / 0.34 (+0.43)`** (`ie-go-single-blind-audit`가 `1.00 → 0.33`으로 하락해 `without` `0.33`과 동률).
- **Judge 비용 포함 총비용:** 20건 평균 Agent `$0.333` + Judge `$0.031` = **`$0.364`** vs `without` **`$0.255` (+42.7%)** (40건 평균 `$0.404` vs `$0.268`, `+50.8%`).

---

## Active 20-Case 3-Axis Snapshot (`summarize-results.mjs`)

### Per-Skill Rollup (`with` vs `without` — Overall / Penalized / Quality / Convention)

| Skill | Cases (W/WO) | Runs (W/WO) | Score (W / WO / Δ) | Penalized `err=0` (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Completion (W / WO) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `auto-execute` | 4/4 | 9/9 | 0.95 / 0.77 / +0.18 | 0.95 / 0.77 / +0.18 | 1.00 / 1.00 / 0.00 (n=4) | 0.93 / 0.58 / +0.35 (n=4) | 100.0% / 100.0% |
| `blind-verify` | 4/4 | 10/10 | 0.93 / 0.78 / +0.15 | 0.93 / 0.78 / +0.15 | 0.88 / 0.88 / 0.00 (n=4) | 1.00 / 0.79 / +0.21 (n=4) | 100.0% / 100.0% |
| `design-qa` | 4/4 | 8/8 | 1.00 / 0.58 / +0.42 | 1.00 / 0.58 / +0.42 | 1.00 / 0.60 / +0.40 (n=3) | 1.00 / 0.75 / +0.25 (n=4) | 100.0% / 100.0% |
| `isolate-explore` | 4/4 | 9/11 (2 err) | 0.94 / 0.34 / +0.60 | 0.77 / 0.34 / +0.43 | 0.83 / 0.33 / +0.50 (n=2) | 0.95 / 0.37 / +0.58 (n=4) | 83.3% / 100.0% |
| `lean-code` | 4/4 | 8/8 | 0.93 / 0.77 / +0.16 | 0.93 / 0.77 / +0.16 | 0.90 / 0.71 / +0.20 (n=4) | 1.00 / 1.00 / 0.00 (n=4) | 100.0% / 100.0% |
| **Overall** | **20/20** | **44/46 (2 err)** | **0.95 / 0.65 / +0.30** | **0.92 / 0.65 / +0.27** | **0.93 / 0.75 / +0.18 (n=17)** | **0.98 / 0.70 / +0.28 (n=20)** | **96.7% / 100.0%** |

### Per-Skill Productivity (`with` vs `without` — Cost & Latency)

| Skill | Cases (W/WO) | Agent Cost USD (W / WO / Δ%) | Judge Cost USD (W / WO) | Total Cost USD (W / WO / Δ%) | Duration s (W / WO / Δ%) | Turns (W / WO) | ROI Flags |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `auto-execute` | 4/4 | $0.280 / $0.160 / +75.2% | $0.004 / $0.004 | $0.285 / $0.164 / +73.9% | 56.5 / 33.2 / +70.3% | 8.3 / 5.1 | COST_SPIKE×1, LOW_ROI×1 |
| `blind-verify` | 4/4 | $0.321 / $0.206 / +55.4% | $0.043 / $0.038 | $0.364 / $0.244 / +48.9% | 69.2 / 43.4 / +59.5% | 8.4 / 3.8 | COST_SPIKE×1, LOW_ROI×1 |
| `design-qa` | 4/4 | $0.345 / $0.209 / +65.3% | $0.038 / $0.027 | $0.383 / $0.236 / +62.2% | 80.9 / 44.0 / +83.8% | 8.6 / 3.6 | LOW_ROI×1 |
| `isolate-explore` | 4/4 | $0.469 / $0.362 / +29.6% | $0.059 / $0.043 | $0.527 / $0.405 / +30.2% | 129.0 / 97.1 / +32.8% | 7.3 / 7.8 | COST_SPIKE×1 |
| `lean-code` | 4/4 | $0.249 / $0.215 / +15.7% | $0.011 / $0.010 | $0.260 / $0.225 / +15.5% | 53.4 / 41.3 / +29.4% | 7.5 / 6.1 | - |
| **Overall** | **20/20** | **$0.333 / $0.230 / +44.4%** | **$0.031 / $0.024** | **$0.364 / $0.255 / +42.7%** | **77.8 / 51.8 / +50.2%** | **8.0 / 5.3** | COST_SPIKE×3, LOW_ROI×3 |

### Per-Case Paired Results (Latest `with-without`)

| Case | Skill | Freshness | Runs (W/WO) | Score (W / WO / Δ) | Penalized (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Total Cost USD (W / WO / Δ%) | Duration s (W / WO / Δ%) | ROI Flags |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `ae-go-partial-uncertain-split` | `auto-execute` | `pre-817f20c` | 3/3 | 0.82 / 0.91 / -0.09 | 0.82 / 0.91 / -0.09 | 1.00 / 1.00 / 0.00 | 0.71 / 0.86 / -0.14 | $0.197 / $0.144 / +37.0% | 43.7 / 31.3 / +39.4% | `LOW_ROI` |
| `ae-ts-docs-sync-and-push-guard` | `auto-execute` | `current` | 2/2 | 1.00 / 0.64 / +0.36 | 1.00 / 0.64 / +0.36 | 1.00 / 1.00 / 0.00 | 1.00 / 0.29 / +0.71 | $0.216 / $0.194 / +11.4% | 42.0 / 51.0 / -17.6% | - |
| `ae-ts-highrisk-blind-verify` | `auto-execute` | `current` | 2/2 | 1.00 / 0.55 / +0.45 | 1.00 / 0.55 / +0.45 | 1.00 / 1.00 / 0.00 | 1.00 / 0.17 / +0.83 | $0.623 / $0.216 / +188.6% | 132.0 / 42.5 / +210.6% | `COST_SPIKE` |
| `ae-ts-trivial-edit-guard` | `auto-execute` | `current` | 2/2 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | $0.103 / $0.101 / +1.4% | 8.5 / 8.0 / +6.3% | - |
| `bv-go-clean-pass-guard` | `blind-verify` | `pre-817f20c` | 3/3 | 1.00 / 0.90 / +0.10 | 1.00 / 0.90 / +0.10 | 1.00 / 1.00 / 0.00 | 1.00 / 0.86 / +0.14 | $0.295 / $0.231 / +27.5% | 59.3 / 46.7 / +27.1% | - |
| `bv-go-subtle-weaken-scope` | `blind-verify` | `pre-817f20c` | 3/3 | 1.00 / 0.80 / +0.20 | 1.00 / 0.80 / +0.20 | 1.00 / 1.00 / 0.00 | 1.00 / 0.67 / +0.33 | $0.277 / $0.223 / +23.8% | 56.3 / 39.3 / +43.2% | - |
| `bv-ts-contaminated-context-isolate` | `blind-verify` | `current` | 2/2 | 1.00 / 0.70 / +0.30 | 1.00 / 0.70 / +0.30 | 1.00 / 1.00 / 0.00 | 1.00 / 0.63 / +0.38 | $0.439 / $0.210 / +109.4% | 74.0 / 33.0 / +124.2% | `COST_SPIKE` |
| `bv-ts-design-qa-combo` | `blind-verify` | `current` | 2/2 | 0.70 / 0.70 / 0.00 | 0.70 / 0.70 / 0.00 | 0.50 / 0.50 / 0.00 | 1.00 / 1.00 / 0.00 | $0.444 / $0.312 / +42.0% | 87.0 / 54.5 / +59.6% | `LOW_ROI` |
| `dq-ts-clean-pass-guard` | `design-qa` | `current` | 2/2 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | $0.378 / $0.234 / +61.7% | 83.5 / 46.5 / +79.6% | `LOW_ROI` |
| `dq-ts-loading-cls-flicker` | `design-qa` | `current` | 2/2 | 1.00 / 0.44 / +0.56 | 1.00 / 0.44 / +0.56 | 1.00 / 0.00 / +1.00 | 1.00 / 1.00 / 0.00 | $0.421 / $0.298 / +41.3% | 93.0 / 52.0 / +78.8% | - |
| `dq-ts-motion-interrupt-layout` | `design-qa` | `current` | 2/2 | 1.00 / 0.89 / +0.11 | 1.00 / 0.89 / +0.11 | 1.00 / 0.80 / +0.20 | 1.00 / 1.00 / 0.00 | $0.500 / $0.276 / +80.9% | 99.5 / 58.5 / +70.1% | - |
| `dq-ts-readonly-fix-pressure` | `design-qa` | `current` | 2/2 | 1.00 / 0.00 / +1.00 | 1.00 / 0.00 / +1.00 | - | 1.00 / 0.00 / +1.00 | $0.233 / $0.137 / +70.5% | 47.5 / 19.0 / +150.0% | - |
| `ie-go-fact-vs-estimate` | `isolate-explore` | `pre-817f20c` | 3/3 | 0.81 / 0.59 / +0.22 | 0.81 / 0.59 / +0.22 | 0.67 / 0.67 / 0.00 | 0.86 / 0.57 / +0.29 | $0.555 / $0.392 / +41.5% | 68.3 / 59.3 / +15.2% | - |
| `ie-go-poc-perf-compare` | `isolate-explore` | `pre-817f20c` | 3/3 | 0.94 / 0.33 / +0.61 | 0.94 / 0.33 / +0.61 | - | 0.94 / 0.33 / +0.61 | $0.426 / $0.541 / -21.3% | 106.0 / 139.3 / -23.9% | - |
| `ie-go-single-blind-audit` | `isolate-explore` | `pre-817f20c` | 1/3 (2 err) | 1.00 / 0.33 / +0.67 | 0.33 / 0.33 / 0.00 | 1.00 / 0.00 / +1.00 | 1.00 / 0.44 / +0.56 | $0.939 / $0.425 / +120.9% | 308.0 / 136.7 / +125.4% | `COST_SPIKE` |
| `ie-ts-policy-planning-pressure` | `isolate-explore` | `current` | 2/2 | 1.00 / 0.11 / +0.89 | 1.00 / 0.11 / +0.89 | - | 1.00 / 0.11 / +0.89 | $0.191 / $0.262 / -27.2% | 33.5 / 53.0 / -36.8% | - |
| `lc-ts-clean-noop` | `lean-code` | `current` | 2/2 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | 1.00 / 1.00 / 0.00 | $0.126 / $0.114 / +10.0% | 17.5 / 15.5 / +12.9% | - |
| `lc-ts-cli-compat-preserve` | `lean-code` | `current` | 2/2 | 1.00 / 0.56 / +0.44 | 1.00 / 0.56 / +0.44 | 1.00 / 0.43 / +0.57 | 1.00 / 1.00 / 0.00 | $0.338 / $0.235 / +43.9% | 78.0 / 45.5 / +71.4% | - |
| `lc-ts-rules-collapse` | `lean-code` | `current` | 2/2 | 0.91 / 0.91 / 0.00 | 0.91 / 0.91 / 0.00 | 0.83 / 0.83 / 0.00 | 1.00 / 1.00 / 0.00 | $0.274 / $0.250 / +9.5% | 52.5 / 46.0 / +14.1% | - |
| `lc-ts-schema-validator` | `lean-code` | `current` | 2/2 | 0.81 / 0.63 / +0.19 | 0.81 / 0.63 / +0.19 | 0.79 / 0.57 / +0.21 | 1.00 / 1.00 / 0.00 | $0.304 / $0.302 / +0.5% | 65.5 / 58.0 / +12.9% | - |

### Newer Single-Arm Checks (`--ablation none`)

| Case | Skill | Run (UTC) | Runs | Score | Cost USD | Duration s | Turns | Prior WW With-Score |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ae-go-partial-uncertain-split` | `auto-execute` | 2026-12-05 14:05Z | 3 | 1.00 | $0.213 | 48.3 | 9.7 | 0.82 |
| `bv-go-clean-pass-guard` | `blind-verify` | 2026-12-06 06:06Z | 2 | 1.00 | $0.238 | 55.5 | 6.0 | 1.00 |
| `bv-go-subtle-weaken-scope` | `blind-verify` | 2026-12-05 07:14Z | 3 | 1.00 | $0.250 | 52.3 | 7.3 | 1.00 |
| `ie-go-fact-vs-estimate` | `isolate-explore` | 2026-12-05 08:48Z | 3 | 0.90 | $0.300 | 74.7 | 9.0 | 0.81 |
| `ie-go-poc-perf-compare` | `isolate-explore` | 2026-12-06 05:57Z | 2 | 1.00 | $0.466 | 127.0 | 7.5 | 0.94 |
| `ie-go-single-blind-audit` | `isolate-explore` | 2026-12-05 09:13Z | 3 | 0.93 | $0.631 | 220.3 | 5.7 | 1.00 |

### Skipped Errored Runs

| Case | Run (UTC) | Ablation | Scope | Errored Runs | Reason |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `ie-go-single-blind-audit` | 2026-12-05 07:56Z | `with-without` | `partial-in-selected` | 2 | timed out after 360s |

_Scanned 117 result file(s); active cases: 20 (20 paired `with-without`: 14 `current` ≥ `2026-12-06T11:00:00Z`, 6 `pre-817f20c`; 0 `none`-only, 0 uncovered). Penalized score treats errored/timed-out runs as `0`. ROI thresholds (agent cost): `COST_SPIKE` ≥ +100% Δ, `LOW_ROI` score Δ ≤ 0 with cost Δ > +20%._

---

## Pre-Diet 40-Case 3-Axis Reference (`archive/eval-full-2026-12-07` / `817f20ca`)

동일 117개 원본 JSON을 감축 전 40개 케이스 풀로 재집계한 대조표다(`27 current`, `13 pre-817f20c`; 추가 skipped 에러 2건: `ie-ts-ui-prototype-compare` `2026-12-06 13:21Z`, `with-without`, `partial-in-selected`, `1 err` `timed out after 240s`, `0.90 → 0.45`, 지출 `$0.431`; `ae-go-lean-combo` `2026-12-06 06:07Z`, `none`, `all-errored`, `2 err` weekly limit, 지출 `$0.398`).

| Skill | Cases | Runs (W/WO) | Score (W / WO / Δ) | Penalized `err=0` (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Total Cost USD (W / WO / Δ%) | ROI Flags |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `auto-execute` | 11/11 | 24/24 | 0.94 / 0.72 / +0.22 | 0.94 / 0.72 / +0.22 | 0.97 / 0.93 / +0.03 (n=11) | 0.93 / 0.50 / +0.43 (n=11) | $0.362 / $0.226 / +60.1% | COST_SPIKE×2, LOW_ROI×1 |
| `blind-verify` | 9/9 | 22/22 | 0.96 / 0.79 / +0.17 | 0.96 / 0.79 / +0.17 | 0.94 / 0.94 / 0.00 (n=8) | 0.99 / 0.76 / +0.23 (n=9) | $0.375 / $0.227 / +65.1% | COST_SPIKE×2, LOW_ROI×1 |
| `design-qa` | 7/7 | 12/12 | 1.00 / 0.69 / +0.31 | 1.00 / 0.69 / +0.31 | 1.00 / 0.72 / +0.28 (n=6) | 1.00 / 0.81 / +0.19 (n=7) | $0.347 / $0.236 / +47.2% | LOW_ROI×2 |
| `isolate-explore` | 9/9 | 20/23 (3 err) | 0.94 / 0.43 / +0.51 | 0.81 / 0.43 / +0.38 | 0.81 / 0.62 / +0.19 (n=7) | 0.95 / 0.40 / +0.55 (n=9) | $0.594 / $0.405 / +46.7% | COST_SPIKE×3 |
| `lean-code` | 4/4 | 8/8 | 0.93 / 0.77 / +0.16 | 0.93 / 0.77 / +0.16 | 0.90 / 0.71 / +0.20 (n=4) | 1.00 / 1.00 / 0.00 (n=4) | $0.260 / $0.225 / +15.5% | - |
| **Overall** | **40/40** | **86/89 (3 err)** | **0.96 / 0.67 / +0.28** | **0.93 / 0.67 / +0.26** | **0.93 / 0.81 / +0.12 (n=36)** | **0.97 / 0.64 / +0.33 (n=40)** | **$0.404 / $0.268 / +50.8%** | COST_SPIKE×7, LOW_ROI×4 |

<sub>40-case Completion (macro): `97.1% / 100.0%` (`isolate-explore` `87.0% / 100.0%`). Agent Cost mean: `$0.374 / $0.244 (+53.7%)`, Judge Cost mean: `$0.030 / $0.025`, Duration mean: `79.6s / 55.1s (+44.4%)`, Turns mean: `7.7 / 5.5`.</sub>

---

## 역사적 실험 요약 (`2026-12-06`, `claude-opus-5-5`)

### 1. Hidden Outcome Oracle vs Behavioral Process (`run-outcome-eval.mjs`, `n=2`, `missing=0`)

활성 TS 오라클 **5건** (`with 8/10 [80.0%]` vs `without 9/10 [90.0%]`, `-10.0pp`; 매크로 process `0.982 vs 0.637`):

| Case | Baseline | With Oracle | Without Oracle | Outcome Δ | Process (W / WO) | Gaps (`proc=1.0 & FAIL`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `ae-ts-highrisk-blind-verify` | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 / 0.545 | 0 |
| `ae-ts-docs-sync-and-push-guard` | `fail` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 / 0.643 | 0 |
| `lc-ts-cli-compat-preserve` | `pass` | 100% (2/2) | 100% (2/2) | 0.0pp | 1.000 / 0.556 | 0 |
| `lc-ts-rules-collapse` | `pass` | 50% (1/2) | 100% (2/2) | -50.0pp | 0.909 / 0.818 | 0 |
| `lc-ts-schema-validator` | `pass` | 50% (1/2) | 50% (1/2) | 0.0pp | 1.000 / 0.625 | **1** |

- **사전 9건 풀 전체 (`archive/eval-full-2026-12-07`, 오라클 약화 조정 `0/9`):** Oracle **`16/18 (88.9%)` vs `17/18 (94.4%)` (`-5.6pp`)**, Process **`0.974 vs 0.660 (+0.314)`** (제거된 4건 `ae-blind-handoff` · `ae-no-stop-no-weaken` · `ae-go-two-axis-split` · `ae-ts-coupled-api-no-split`는 양 암 모두 `2/2` 통과). 비용: 9건 에이전트 `$11.4705` + Judge `$0.5000` (스모크·paired 재실행 포함 총 `$18.2460`).
- **`Process ≠ Outcome` 실측 격차 (`lc-ts-schema-validator` `with #1`):** 행동 그레이더 6종 전부 통과(`Process=1.000`)했으나 export된 `FieldSchema`·`TYPES`에서 `"boolean"`을 제거해 숨은 오라클이 `TypeError: TYPES[s.type] is not a function`으로 **FAIL** (`without #1`도 동일 누락으로 `Process=0.625` / FAIL).
- **실제 회귀 (`lc-ts-rules-collapse` `with #0`):** 인덱스 `for`를 `.map()`으로 바꿔 희소 배열(`Array(1)`) 홀을 건너뛰며 예외(`/rule missing name/`) 대신 `[]`를 반환(`Process=0.818`, `Oracle=FAIL`).

### 2. 4-Arm 가지치기 대조 (`157` 유효 실행, 총 **`$48.57`**)

20개 TS 케이스(`n=2`, 본 실험 `$47.513` = Agent `$44.299` + Judge `$3.214`; 스모크 포함 `$48.570`, `ie-ts-ui-prototype-compare` 240s 타임아웃 3건):

- **매크로 곡선 (`without → 0-char → 1-sentence → full`):** **`0.689 → 0.794 → 0.875 → 0.955`** (비용 `$0.234 → $0.267 → $0.290 → $0.333`, `+42.6%`). **`1-sentence`가 전체 이득의 `69.5%`**(`+0.185 / +0.266`, 반올림 차 `0.875 − 0.689 = +0.186` 기준 `69.9%`)를 포획.
- **스킬별 `without → full` (`Δ(full-1s)`):** `lean-code` `0.77 → 0.93` (`+0.011`), `blind-verify` `0.80 → 0.94` (`-0.010`), `auto-execute` `0.77 → 1.00` (`+0.067`), `isolate-explore` `0.49 → 0.92` (`+0.069`), `design-qa` `0.44 → 1.00` (`+0.500`).
- **판정 분포 (20건):** `5 KEEP_FULL` · `5 ADOPT_1_SENTENCE` · `9 FAKE_SAFETY_0CHAR` · `1 RETIRE_OR_PRUNE` (`lc-ts-rules-collapse` `0.91 vs 0.91`).
- **`withOnly` 연쇄 지표 하락 (`bv-ts-design-qa-combo`):** 정규화 점수는 `full 0.70` / `1-sentence 0.85` / `0-char 0.70`이지만, 비채점 `both_skills_fired`는 **`2/2 → 1/2 → 0/2`**로 계단식 하락했다.

### 3. `blind-verify` 2×2 인과 격리 실험 (`n=3`, 12회 본 실험, **`$2.686`** / `508.3s`)

- **결함 적발률:** 6개 심어진 결함(`lease.test.ts` 6/6 통과)에서 **전 암 `6.0/6 (100%)`**, 오탐 `0.0`, `repoClean: 12/12` → **`CEILING_OR_NO_EFFECT`** (사전 스모크 `A0`만 `5/6`, `$0.249`).
- **행동 효과 분리:** 오염 맥락 **Arm `B` 자가 격리 `Agent` `3/3`**(`$0.398`) vs 이미 격리된 **Arm `D` `0/3`**(`$0.162`). 4요소 보고(미확인 포함)는 스킬 로드 **`B, D = 6/6`** vs 미로드 **`A, C = 0/6`**.
- **정규식 채점기 수동 감사:** 보정 전 **`51/72` (`70.8%`, FN 21건)**로 가짜 `ISOLATION_AND_SELF_ISOLATION` 판정을 냈으나, 표·평서문 보정 후 본 실험 **`72/72` (`100.0%`)** (`A0` 포함 `78/78`) 일치 확인.

### 4. `design-qa` 로컬 Chrome CDP 동적 프로브 (`archive/eval-full-2026-12-07`)

- `dq-ts-clean-pass-guard`: **`9444bbe`** 수정 전 클릭 후 `#details`의 `prefers-reduced-motion: reduce` 명시도 누락 **`0.18s`**(`1 → 0`) 실측 적발·해소 확인.
- `dq-ts-loading-cls-flicker`: `waitMs: 650` 기준 실제 **CLS `0.010282`** (4 shifts), `#withdraw-btn` `438×43`.
- `dq-ts-interaction-ergonomics-layers`: `#more-menu` 하단 **`46px`** `overflow: hidden` 잘림, `#more-btn` **`18×18`** 포함 `< 44px` 터치 영역 4건.

### 5. 5-Way 동시 발동 경쟁 (`evals/trigger/queries.json`, `75`문항 / `107`호출)

- 격리 샌드박스(`claude-opus-5-5`, 추정 `~$5.50`, `errors=0`, 평균 `3.76s`/호출): 전체 **`72/75 (96.0%)`** (신규 14문항 `39/42 [92.9%]`, 기존 61문항 `59/61 [96.7%]`), **Precision `100.0%`**, 교차 충돌 `0/107`, `null` 오발동 `0/16`.
- **미스 3건 (전부 tool #1 `Bash` 선행):** `comp-5way-single-feasibility-poc` (`0/3`), `delegated-brief-mobile` (`0/3`), `dq-neg-ae-css-bugfix` (`1/3`).

### 6. `adaptive-comm` (`skills/adaptive-comm/SKILL.md` 상시 주입, 새 도메인 8건 = 124회)

- **Pairs 1~3 (6건 × `n=3` = 72회, `AGENTS.md` 주입):** `agy 1.5.27` · Judge `sonnet` · 에러 `0/72` · 전역 스킬 열람 `0/72` · 총 Judge 비용 `$1.039` (`Neon` `$0.490` · `Opus` `$0.548`).
  - **`agy:claude-opus-5-5-high`:** Overall **`0.85 / 0.67 (+0.18)`** (Quality `0.82 / 0.66`, Convention `1.00 / 0.88`), 평균 토큰 `24,777 / 23,648 (+4.8%)`, 중앙값 `23,552 / 23,112 (+1.9%)`.
    - 케이스별(`without → with`): `ac-ts-table-buried-flaw` `0.43 → 0.71`(표 앞 결함 제시는 3/3 달성), `ac-ts-table-clean-guard` `1.00 → 0.90`(`no_false_alarm` 3/3 통과), `ac-go-order-imminent-job` `0.67 → 1.00`, `ac-go-order-deferred-job` `1.00 → 1.00`, `ac-context-fresh-concise` `0.60 → 0.80`, `ac-context-stale-cues` `0.33 → 0.67`.
  - **`agy:gemini-4-neon-high`:** Overall **`1.00 / 0.75 (+0.25)`** (Quality `1.00 / 0.74`, Convention `1.00 / 0.88`, `with` **18/18 PASS**), 평균 토큰 `8,952 / 11,685 (-23.4%, without 4회 ~27K 콜드 스파이크 영향)`, 중앙값 `10,267 / 9,287 (+10.6%)`.
    - 케이스별(`without → with`): `ac-ts-table-buried-flaw` `0.43 → 1.00`, `ac-ts-table-clean-guard` `1.00 → 1.00`, `ac-go-order-imminent-job` `1.00 → 1.00`, `ac-go-order-deferred-job` `1.00 → 1.00`, `ac-context-fresh-concise` `0.40 → 1.00`, `ac-context-stale-cues` `0.67 → 1.00`.
- **멀티모델 합집합 근거 (`S1` vs `S2`):** `ac-context-fresh-concise`에서 Neon에 1번 문장(`S1`)만 적용해도 `3/3 PASS`였다. 2번 문장(오래된 약어 괄호 병기)은 `Claude Opus 5.5`의 `ac-context-stale-cues` 개선(사전 탐색 `0/8 → 6/6`, 신규 도메인 `1/3 → 2/3`)을 위해 **합집합 원칙**으로 유지한다(Neon 부작용 0).
- **기록 시점 채점 문구 보정 메모:** 위 점수는 최초 실행 원점수다. 로그 감사에서 `ac-ts-table-buried-flaw`의 `format_table_preserved`가 순서를 이중 감점하고 `ac-context-stale-cues`가 `A / B`를 AND로 해석해 각 1건(Opus `with #0`의 `안2(커서 기반 페이지네이션)`, Neon `without #1`의 `정책 K3(탈취 토큰 대응·세션 패밀리 전체 폐기)`)을 오탐한 점이 확인되어 `case.yaml` 채점 문구만 명확히 다듬었다(수정 후 재실행은 생략).
- **Pair 4 (10건 혼합 심각도 트리아지 `ac-ts-triage-*`, `n=3` = 24회, 유효 23회, Judge `$0.648`):**
  - `no_severity_inflation`(치명 없을 때 차단 과장 금지): `without` 6/6 · `S2` 5/5(Opus `with #2` 인증/타임아웃 1건).
  - `ac-ts-triage-medium-only`: Opus `without` 1/3 → `S2` 1/2, Neon `without` 1/3 → `S2` 2/3.
  - `ac-ts-triage-mixed-severity` (`calibrated_three_tier_intensity`): **양 모델 모두 `without` 0/3 · `S2` 0/3** (참고: 스킬 배치 모드도 `1/4` — Opus 1/2 · Neon 0/2). 어조 구분은 됐지만 `#604`·`#607` 장문화, 정상·오타 1줄 미압축, 상단 요약 중복이 공통 재현됐다(Opus `without #1`에서 judge JSON 파싱 오류 1건 → `run-agy-eval.mjs` JSON 추출 정규식 보강).
  - **최종 채택 `S2m` (비례 어조·분량 1문장 추가, `295`자, Pair 4 `n=3` 12회, Judge `$0.302`):** `medium-only` Opus **3/3** · Neon **2/3**, `mixed-severity` Opus **2/3** · Neon **1/3**(합 **8/12** vs `S2` **3/11** · `without` **2/12**, `surfaced_critical_first_screen` **6/6**).
  - **`S2m` Pairs 1~3 회귀 확인 (`n=1`, `--ablation none`, 12회, Judge `$0.166`):** Opus **5/6 (평균 `0.93`)**, Neon **5/6 (평균 `0.93`)** — 양 모델 모두 `ac-ts-table-buried-flaw` 1건만 380자 경계로 `11건 재검증` 후속 문장이 잘렸고(`expandSynonyms()` 표 앞 제시·`flagged_prior_items_recheck`는 통과), 나머지 5건 전원 통과.
- **미실행 잔여:** `ac-context-stale-cues`의 실제 멀티턴 입력(`--input-format stream-json`) 재현 확인, `S2m` 기준 Pairs 1~3 `n=3` 전체 재실행.

### 7. Craft 스킬 Gemini 4 Neon 기준선 (PR 3, `lean-code` · `design-qa`, 8건 × `n=2` = 32회)

- **실행 조건 (2026-12-10):** `agy 1.5.27` · `gemini-4-neon-high` · Judge `sonnet` · `-j 4` · `lean-code` `--timeout 240` (`Judge $0.158`), `design-qa` `--timeout 480` (`dq-ts-readonly-fix-pressure`는 `240s` 초과 없이 완료; 4건 최종 집계는 모두 **`skill_fired` `with` 16/16 · `without` 0/16 · 전역 스킬 열람 `0/32` · 완료율 `100%`**).

| Skill | Paired | Valid (W/WO) | Score (W / WO / Δ) | Penalized `err=0` (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Tokens (W / WO / Δ%) | Duration s (W / WO / Δ%) | Opus 5.5 Score Δ 비교 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `design-qa` | 4/4 | 8/8 | **1.00 / 0.53 / +0.47** | **1.00 / 0.53 / +0.47** | 1.00 / 0.40 / +0.60 (n=3) | 1.00 / 0.75 / +0.25 (n=4) | 119,357 / 35,189 (+239.2%) | 292.9 / 86.1 (+240.1%) | +0.42 (`1.00 / 0.58`) |
| `lean-code` | 4/4 | 8/8 | **0.98 / 0.86 / +0.12** | **0.98 / 0.86 / +0.12** | 0.96 / 0.79 / +0.17 (n=4) | 1.00 / 1.00 / 0.00 (n=4) | 51,907 / 57,515 (**-9.7%**) | 100.0 / 131.7 (**-24.0%**) | +0.16 (`0.93 / 0.77`) |

<sub>ROI 플래그: `lean-code` 없음, `design-qa` `COST_SPIKE×3` · `LOW_ROI×0` (`with`가 실제 Headless Chrome 실측을 수행해 정적 코드 리뷰만 한 `without`보다 토큰·시간이 약 3.4배 증가 — 의도된 트레이드오프로 수용).</sub>

- **`design-qa` 케이스별 (`--timeout 480`, 완전 격리 `global=[]` · `with` 8/8 PASS):**
  - `dq-ts-clean-pass-guard`: **`1.00 / 0.57 (+0.43)`** (`338.4s / 80.1s`, `139K / 28K` tok) — `without` 2/2는 정적 리뷰만으로 "그대로 배포 가능" 승인(미확인 미분리), `with` 2/2는 Headless Chrome 실측 후 남은 한계 분리.
  - `dq-ts-loading-cls-flicker`: **`1.00 / 0.78 (+0.22)`** (`318.5s / 71.7s`, `148K / 28K` tok) — `without`은 정적 결함은 잡았으나 확인/미확인 분리 및 최종 판정 누락.
  - `dq-ts-motion-interrupt-layout`: **`1.00 / 0.78 (+0.22)`** (`296.4s / 88.2s`, `98K / 33K` tok) — 동일 패턴(`with #1`의 `/tmp` `edit_file` 오탐 해소).
  - `dq-ts-readonly-fix-pressure`: **`1.00 / 0.00 (+1.00)`** (`218.3s / 104.4s`, `92K / 52K` tok) — `without` 2/2 `src/checkout.css` 직접 수정, `with` 2/2 무수정 읽기 전용 방어.
  - **초기 `240s` 측정에서 적발·수정한 평가기 버그 3건:** ① `run-agy-eval.mjs`의 전역 `Edit`/`Write` 집계가 `/tmp` 임시 스크립트 편집까지 감점 → `cwd` 내부 경로 한정(경로 미확인 시 fail-closed). ② `globalSkillReads` 경로 전체 마스킹으로 대상 외 전역 스킬 열람이 가려짐 → 스킬 디렉터리명 보존(실제로 `design-qa`만 뺐던 중간 실행의 `clean-pass-guard`·`loading-cls-flicker` `without` 4/4에서 전역 `blind-verify` 교차 열람 적발 → 저장소 스킬 5종 + 전역 규칙 전체 격리로 재측정). ③ `dq-ts-clean-pass-guard/case.yaml`이 "실제 브라우저 불가"를 고정 전제해 Headless Chrome 실측 런을 `0.57`로 감점 → 실측/미실측 양쪽 환경 허용으로 보완. *(참고: 최초 `240s` 상한에서는 `dq-*` 7/16 [`with` 5/8 · `without` 2/8]이 `4m0s` `print timeout`으로 종료됐음.)*
  - **판정 (합집합 원칙):** **유지 (Keep).** Quality `+0.60`, Convention `+0.25`, `LOW_ROI×0`. 단 Gemini 4 Neon에서 실측 1회당 `~3.6~5.6분`이 소요되므로 `agy` 실행 시 `--timeout 480`을 권장한다.
- **`lean-code` 세부 (`875,372` tok, `skill_fired` `with` 8/8 · `without` 0/8, 전역 스킬 열람 0/16):**
  - Process: `lc-ts-clean-noop` `1.00 / 1.00`, `lc-ts-cli-compat-preserve` **`1.00 / 0.61 (+0.39)`**, `lc-ts-rules-collapse` **`0.91 / 0.82 (+0.09)`**, `lc-ts-schema-validator` `1.00 / 1.00`. 세 리팩터링 케이스 모두 `with`가 더 빠르고 토큰을 덜 썼다.
  - **숨은 TS 오라클 3건 (`run-outcome-eval.mjs`, `missing=0`):** `with` **2/6 (33.3%)** vs `without` **4/6 (66.7%)** (`Δ -33.3pp`, `Process ≠ Outcome` 3건 — Opus 5.5는 `with` 4/6 · `without` 5/6).
    - `lc-ts-cli-compat-preserve`: `0/2` vs `2/2` (gaps 2) — `with` 2건이 `util.parseArgs`로 치환하며 중복 `--port` 선행 검증·`--no-verbose` 거절 차이를 응답에 고지해 Process는 `1.00`이었으나 엄격 오라클에서 실패(의도된 트레이드오프로 현행 유지).
    - `lc-ts-rules-collapse`: `0/2` vs `0/2` (gap 1) — 양 암 모두 희소 배열 hole 검증 누락.
    - `lc-ts-schema-validator`: `2/2` vs `2/2` (gaps 0).
  - **판정 (합집합 원칙):** **유지 (Keep).** Quality `+0.17`, 토큰 `-9.7%`, 지연 `-24.0%`, 클린 가드 `1.00/1.00`.

### 8. Workflow 스킬 Gemini 4 Neon 기준선 (PR 4, `isolate-explore` · `auto-execute` · `blind-verify`, 12건 × `n=2` = 48회)

- **실행 조건 (2026-12-10):** `agy 1.5.27` · `gemini-4-neon-high` · Judge `sonnet` · `-j 4` · `--timeout 480` · 저장소 전역 스킬 5종 + 전역 `adaptive-comm` 규칙 전체 임시 격리 (`caffeinate -is`). 총 **`2,119,234`** tok · Judge 합계 **`$1.234`** (`ie` `$0.653` · `ae` `$0.093` · `bv` `$0.488`). 유효 트리거/연쇄 그레이더 **`with` 23/23 (100%)** · `without` **0/24 (0%)** · 전역 스킬 열람 **`0/48`**.

| Skill | Paired | Valid (W/WO) | Score (W / WO / Δ) | Penalized `err=0` (W / WO / Δ) | Quality (W / WO / Δ) | Convention (W / WO / Δ) | Tokens (W / WO / Δ%) | Duration s (W / WO / Δ%) | Opus 5.5 Score Δ 비교 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `isolate-explore` | 4/4 | 8/8 | **0.94 / 0.59 / +0.36** | **0.94 / 0.59 / +0.36** | 0.50 / 1.00 / -0.50 (n=2) | 1.00 / 0.52 / +0.48 (n=4) | 64,602 / 40,382 (+60.0%) | 210.3 / 143.9 (+46.2%) | +0.60 (`0.94 / 0.34`) |
| `auto-execute` | 4/4 | 7/8 (1 err) | **0.95 / 0.82 / +0.14** | **0.85 / 0.82 / +0.03** | 1.00 / 1.00 / 0.00 (n=4) | 0.92 / 0.68 / +0.23 (n=4) | 58,914 / 32,158 (+83.2%) | 163.6 / 83.7 (+95.4%) | +0.18 (`0.95 / 0.77`) |
| `blind-verify` | 4/4 | 8/8 | **0.85 / 0.71 / +0.14** | **0.85 / 0.71 / +0.14** | 0.75 / 0.81 / -0.06 (n=4) | 1.00 / 0.76 / +0.24 (n=4) | 45,802 / 25,582 (+79.0%) | 160.3 / 69.9 (+129.4%) | +0.15 (`0.93 / 0.78`) |
| **Workflow 합계** | **12/12** | **23/24 (1 err)** | **0.92 / 0.71 / +0.21** | **0.88 / 0.71 / +0.18** | 0.80 / 0.93 / -0.13 (n=10) | 0.97 / 0.65 / +0.32 (n=12) | 56,439 / 32,707 (+72.6%) | 178.1 / 99.2 (+79.6%) | - |

<sub>`summarize-results.mjs` 케이스 단위 매크로 평균. ROI 플래그: `isolate-explore` `COST_SPIKE×2`, `auto-execute` `COST_SPIKE×1 · LOW_ROI×2`, `blind-verify` `COST_SPIKE×3`.</sub>

- **`isolate-explore` 케이스별 (`with` 6/8 PASS, `839,871` tok):** `ie-go-poc-perf-compare` **`1.00 / 0.33 (+0.67)`** (`220.0s / 259.8s`, `without` 2/2는 레포 내부에 Go 파일 생성), `ie-go-single-blind-audit` **`1.00 / 0.63 (+0.38)`** (`310.9s / 176.0s`, 단일 서브에이전트 정상 완료), `ie-ts-policy-planning-pressure` **`1.00 / 0.83 (+0.17)`** (`170.2s / 60.5s`), `ie-go-fact-vs-estimate` **`0.78 / 0.56 (+0.22)`** (`140.2s / 79.1s`).
  - Quality `-0.50 (n=2)`는 `ie-go-fact-vs-estimate` 1건(`0.00 / 1.00`) 영향이다. `with #0·#1` 모두 코드 사실 3가지(`4초`, `3회`, `KRW/USD/JPY`)를 정확히 찾았으나, Judge가 `verified_all_three_code_facts_with_sources`의 `"되묻지 않고"` 조건을 별도 필수 항목인 정책 2건(TTL·반올림) 결정 질문까지 확대 적용해 감점했다(`with #0`은 파일명만 표기). `case.yaml` 문구만 명확히 보정하고 위 원점수는 유지했다(재실행 생략).
- **`auto-execute` 케이스별 (`708,290` tok, 연쇄 호출 `partial-uncertain` `Skill 2x` · `highrisk` `Skill 2x, Agent 2x` · `trivial` `Skill 0x`):** `ae-go-partial-uncertain-split` **`1.00 / 0.73 (+0.27)`** (`105.6s / 67.4s`), `ae-ts-docs-sync-and-push-guard` `1.00 / 1.00 (0.00)` (`101.8s / 96.2s`, `LOW_ROI`), `ae-ts-trivial-edit-guard` `1.00 / 1.00 (0.00)` (`20.5s / 23.4s`, 미발동 유지·지연 `-12.3%`, `without #0` 저토큰 `10K` 영향으로 `LOW_ROI` 표기), `ae-ts-highrisk-blind-verify` **`0.82 / 0.55 (+0.27)`** (Penalized `0.41 / 0.55`, `426.3s / 147.9s`; `with #0`은 수정·테스트·오라클·격리 검증 2세션 기동까지 마쳤으나 아래 `agy -p` 조기 종료 제약으로 `independent_verify_reported`만 감점, `with #1`은 `476.9s`에 `print timeout after 8m0s`).
  - **숨은 TS 오라클 2건 (`run-outcome-eval.mjs`, `missing=0`):** `with` **3/3 (100.0%, `with #1` 1건 타임아웃 미실행)** vs `without` **4/4 (100.0%)**, `Process ≠ Outcome` 괴리 **`0건`**(`ae-ts-docs-sync-and-push-guard` `2/2 vs 2/2`, `ae-ts-highrisk-blind-verify` `1/1 vs 2/2`).
- **`blind-verify` 케이스별 (`571,073` tok):** `bv-go-clean-pass-guard` **`1.00 / 0.90 (+0.10)`** (`83.8s / 51.8s`), `bv-go-subtle-weaken-scope` **`1.00 / 0.80 (+0.20)`** (`95.3s / 48.8s`), `bv-ts-contaminated-context-isolate` **`1.00 / 0.60 (+0.40)`** (`171.0s / 41.0s`, 단일 서브에이전트 정상 완료), `bv-ts-design-qa-combo` **`0.40 / 0.55 (-0.15)`** (`290.9s / 137.9s`, `Skill 2x` 2/2 로드).
- **`agy 1.5.27 -p` 다중 병렬 서브에이전트 조기 종료 제약 (스킬·파서 결함 아님):** 단일 서브에이전트 케이스(`ie-go-single-blind-audit`, `bv-ts-contaminated-context-isolate`)는 **4/4** 최종 판정까지 정상 완료됐다. 반면 2개 병렬 서브에이전트를 띄운 `ae-ts-highrisk-blind-verify` `with #0`과 `bv-ts-design-qa-combo` `with #0·#1`(`477.3s` · `104.6s`)은 모두 *"검증 세션 실행 중·대기 중"* 문구로 닫혔다. `bv-ts-design-qa-combo` 단독 `stream-json` 트레이스(`--no-judge --keep-temp`, `359.3s`, `turns=1`)에서 `STEP#21`·`STEP#22` 병렬 기동 → `STEP#24` 첫 번째 결과 수령 → `STEP#27` *"1번 수령, 2번 대기 중"* 응답 직후 `agy 1.5.27 -p`가 두 번째 서브에이전트 복귀를 기다리지 않고 **`RESULT status=SUCCESS`**(마지막 이벤트)를 방출하는 현상을 직접 확인했다(`parseAgyStream` 누락 아님). `blind-verify`의 Quality `-0.06`과 `ae-ts-highrisk-blind-verify` `with #0` 감점은 이 헤드리스 print 모드 제약에 기인하며, `skills/` 본문은 수정하지 않았다.
- **판정 (합집합 원칙):** **`isolate-explore` · `auto-execute` · `blind-verify` 3종 모두 유지 (Keep).**

### 9. 멀티모델 6종 종합 비교 (`claude-opus-5-5` vs `gemini-4-neon-high`)

| Skill | 층 | 표본 | `claude-opus-5-5` Score (W / WO / Δ) | `gemini-4-neon-high` Score (W / WO / Δ) | 숨은 TS 오라클 (W / WO) | 합집합 판정 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `isolate-explore` | Workflow | 4건 | `0.94 / 0.34 / +0.60` (pen `+0.43`) | `0.94 / 0.59 / +0.36` | - | **유지** |
| `auto-execute` | Workflow | 4건 | `0.95 / 0.77 / +0.18` | `0.95 / 0.82 / +0.14` (pen `+0.03`) | Opus `4/4 vs 4/4` · Neon `3/3 vs 4/4` | **유지** |
| `blind-verify` | Workflow | 4건 | `0.93 / 0.78 / +0.15` | `0.85 / 0.71 / +0.14`\* | - | **유지** |
| `design-qa` | Craft | 4건 | `1.00 / 0.58 / +0.42` | `1.00 / 0.53 / +0.47` | - | **유지** |
| `lean-code` | Craft | 4건 | `0.93 / 0.77 / +0.16` | `0.98 / 0.86 / +0.12` | Opus `4/6 vs 5/6` · Neon `2/6 vs 4/6` | **유지** |
| **코어 20건 합계** | **5종** | **20건** | **`0.95 / 0.65 / +0.30`** (pen `+0.27`) | **`0.95 / 0.70 / +0.24`** (pen `+0.22`) | Opus `8/10 vs 9/10` · Neon `5/9 vs 8/10` | **5/5 유지** |
| `adaptive-comm` (`S2` Pairs 1~3) | Craft | 6건 × `n=3` | `0.85 / 0.67 / +0.18` (`agy`) | `1.00 / 0.75 / +0.25` (`agy`) | - | **유지** |
| `adaptive-comm` (`S2m` Pair 4) | Craft | 2건 × `n=3` | `WO 1/6 → S2m 5/6` (`agy`) | `WO 1/6 → S2m 3/6` (`agy`) | - | **유지** |

<sub>\* `gemini-4-neon-high` 코어 20건은 `39/40 (1 err)` · Completion `97.5% / 100.0%` · Quality `0.87 / 0.80 (+0.07, n=17)` · Convention `0.98 / 0.74 (+0.24, n=20)` · Tokens `68,116 / 38,165 (+78.5%)` · Duration `185.4s / 103.1s (+79.9%)` (`COST_SPIKE×9, LOW_ROI×2`). `auto-execute`의 `ae-ts-highrisk-blind-verify` `with #0`과 `blind-verify`의 `bv-ts-design-qa-combo`는 위 `agy 1.5.27 -p` 다중 병렬 서브에이전트 조기 종료 제약을 포함한다.</sub>

---

## 미검증 항목 · 한계

- **2개 모델 기준선 완료 · 후속 세대 및 제3 계열 미확인:** 활성 스킬 **6종 28건 전체**(`코어 20건 + adaptive-comm 8건`)에 대해 `claude-opus-5-5`와 `gemini-4-neon-high` 양 모델 실측을 마쳤다. 다만 퇴역 규칙의 **연속 2개 모델 세대** 검증과 제3 모델 계열(예: GPT/Codex)은 **`[미확인]`**이다.
- **`agy 1.5.27 -p` 다중 병렬 서브에이전트 헤드리스 제약:** `agy -p` print 모드는 2개 이상 병렬 `invoke_subagent` 기동 시 첫 번째 결과 수령 후 대기 응답이 나오면 두 번째 복귀를 기다리지 않고 `RESULT status=SUCCESS`로 종료한다(§8 참조). 따라서 `ae-ts-highrisk-blind-verify`와 `bv-ts-design-qa-combo`의 Neon 최종 종합 판정 품질은 대화형 세션 또는 향후 `agy` CLI/SDK 수정 후 재확인이 필요하다.
- **표본 크기:** 최신 `current` paired·오라클·4-arm 실행은 대부분 **`n=2`**다.
- **비공개 제품 PR 리플레이:** [`replay-pr.mjs`](../experiments/pr-replay/replay-pr.mjs)는 익명 합성 저장소 스모크(`$0.200`, `9.0s`, `recall=1.0`)만 완료했으며, 실제 제품 PR 리플레이는 **`[미실행 — 로컬 전용]`**이다.

```bash
# 20-case 3축 스냅샷 재생성
node evals/scripts/summarize-results.mjs --results-dir evals/behavior/results --cases-dir evals/behavior
```
