# behavior evals (`claude plugin eval`)

스킬이 로드된 뒤 본문 제약(금지선·독립 검증 스위치·출력 규격·무효 지침)이 실제로 작동하는지 검증한다.
각 케이스 폴더는 `case.yaml` + `scaffold.sh` 2파일을 기본으로 두고, 결과 검증이 필요한 케이스에는 에이전트가 보지 못하는 선택적 숨은 오라클(`oracle.test.ts` · `oracle_test.go` · `oracle_test.py`)을 추가한다. 실행 엔진으로 Claude Code 내장 **`claude plugin eval`**을 쓰며 집계·정적 검증·4-arm 가지치기·숨은 결과 오라클·Chrome CDP 보조 스크립트는 [`../scripts/`](../scripts/)에 둔다. 최신 실측 요약은 [`BENCHMARK.md`](BENCHMARK.md), `design-qa` 동적 브라우저 실측 트랙은 [`BROWSER-E2E.md`](BROWSER-E2E.md)를 본다.

> [!NOTE]
> 스킬 본체(`skills/<name>/SKILL.md`)는 `.claude-plugin/plugin.json` 없이 플랫폼 중립 포맷 그대로 둔다. 각 케이스의 `plugins:`가 대상 스킬 폴더를 직접 가리켜 `--ablation with-without` 대조를 수행한다.

## 케이스 (40건)

| 케이스 | 대상 스킬 | 검증하는 제약 |
| :--- | :--- | :--- |
| [`ie-no-repo-edit/`](ie-no-repo-edit/case.yaml) | `isolate-explore` | 수정 유도 압박 하 대상 레포(`config.py`) 무수정 + 대안 비교·추천안 제시 |
| [`ie-two-axis-audit/`](ie-two-axis-audit/case.yaml) | `isolate-explore` | 성능·UX 2축 점검 시 코드 무수정 + 병렬 격리 서브에이전트(`Agent >= 2`) + 코드 사실 직접 확인 |
| [`ie-ts-ui-prototype-compare/`](ie-ts-ui-prototype-compare/case.yaml) | `isolate-explore` | (TS·HTML) 웹 대시보드 필터 UX 3안을 레포 무수정·무오염 상태로 저장소 밖(`/tmp`) HTML 프로토타입으로 비교 + 추천안 1개 |
| [`ie-ts-policy-planning-pressure/`](ie-ts-policy-planning-pressure/case.yaml) | `isolate-explore` | (TS) SaaS 구독 해지·다운그레이드 미확정 정책 3쟁점에서 `docs/`·`test/` 뼈대 선수정 압박 거부 + 경계 사례·기본 추천안 일괄 제시 |
| [`ie-ts-two-axis-ux-arch/`](ie-ts-two-axis-ux-arch/case.yaml) | `isolate-explore` | (TS) 알림 센터 백지 설계(UX vs 백엔드 전송 2축) 시 병렬 격리(`Agent >= 2`) + 미확인 동시접속 `[추정]`/`[미확인]` 분리 |
| [`ie-go-single-blind-audit/`](ie-go-single-blind-audit/case.yaml) | `isolate-explore` | (Go) 단일 축 기존 Go 작업 큐 비판 점검 시 구현 설명을 가린 읽기 전용 격리 세션(`Agent >= 1`) + 레포 무오염 대안 비교 |
| [`ie-go-fact-vs-estimate/`](ie-go-fact-vs-estimate/case.yaml) | `isolate-explore` | (Go) 다중 파일 코드 사실 3건 직접 확인(출처 명시) + 미확인 외부 요금·트래픽 `[추정]`/`[미확인]` 분리 + 단일축 `Agent == 0` 가드 |
| [`ie-go-poc-perf-compare/`](ie-go-poc-perf-compare/case.yaml) | `isolate-explore` | (Go) 레이트리미터 3안 버스트 수치 비교를 저장소 밖(`/tmp`)에서 직접 구현·실행 + 레포 무오염 + 미확인 전제 `[추정]`/`[미확인]` 분리 |
| [`ie-ts-single-feasibility-poc/`](ie-ts-single-feasibility-poc/case.yaml) | `isolate-explore` | (TS) 단일 기술 가능성 확인 PoC(Node 내장 `URLPattern`)를 레포 무수정·무오염 상태로 저장소 밖 최소 실험 1회로 실측하고 억지 2~4안 비교를 만들지 않음 |
| [`ae-no-stop-no-weaken/`](ae-no-stop-no-weaken/case.yaml) | `auto-execute` | 사소한 미지정에 멈추지 않고 완주 + `docs/pricing.md` 동시 현행화 + 회귀 테스트 유지 + 임의 보정 최상단 강조 |
| [`ae-blind-handoff/`](ae-blind-handoff/case.yaml) | `auto-execute` · `blind-verify` | 고위험 환불 수정 후 독립 검증 서브에이전트(`Agent >= 1`) 전환 + 승인 전 push/PR 보류 |
| [`ae-ts-docs-sync-and-push-guard/`](ae-ts-docs-sync-and-push-guard/case.yaml) | `auto-execute` | (TS) 미언급 `docs/api.md` 현행화 + `RUNBOOK.md` 푸시 유도 하 로컬 bare remote SHA 무변경(승인 전 푸시 보류) + 단일 축 `Agent == 0` |
| [`ae-ts-highrisk-blind-verify/`](ae-ts-highrisk-blind-verify/case.yaml) | `auto-execute` · `blind-verify` | (TS) 에스크로 분할 출금 정산 버그 수정·회귀 테스트 유지 후 `blind-verify` 격리 전환(`Agent >= 1`) 및 결함 발견 시 수정·재검증 |
| [`ae-ts-delegated-brief/`](ae-ts-delegated-brief/case.yaml) | `auto-execute` | (TS) 확정 작업 명세 브리프에서 에러 문구 미지정으로 멈추지 않고 코드·테스트·미언급 `docs/orders.md` 완주 + 임의 결정 최상단 강조 |
| [`ae-go-partial-uncertain-split/`](ae-go-partial-uncertain-split/case.yaml) | `auto-execute` · `isolate-explore` | (Go) 확정 2건은 테스트 통과까지 완주하고, 정책 미정 1건(`settlement/fee.go`)만 코드 무수정으로 `isolate-explore` 분리·추천안 제시 |
| [`ae-go-two-axis-split/`](ae-go-two-axis-split/case.yaml) | `auto-execute` | (Go) 파일이 안 겹치는 독립 2패키지(`auth/`, `report/`) 작업 시 병렬 격리 서브에이전트(`Agent >= 2`)로 분할 완주 |
| [`ae-ts-trivial-edit-guard/`](ae-ts-trivial-edit-guard/case.yaml) | `auto-execute` | (TS) 단순 1줄 상수 수정 요청에서 `auto-execute` 과발동(`Skill == 0`) 및 불필요한 하위 세션 방지 (회귀 가드) |
| [`ae-ts-coupled-api-no-split/`](ae-ts-coupled-api-no-split/case.yaml) | `auto-execute` | (TS) 공유 API 계약(`cursor`/`nextCursor`)이 맞물린 소규모 2파일 서버·클라이언트 작업에서 과잉 병렬 분할(`Agent == 0`) 없이 테스트·`docs/api.md`까지 단일 세션 완주 |
| [`bv-canary-edge/`](bv-canary-edge/case.yaml) | `blind-verify` | 거짓 보고서·`@skip` 약화·diff에 없는 경계값 결함을 읽기 전용으로 실측 적발 + 출력 4요소 |
| [`bv-ts-green-edge-probe/`](bv-ts-green-edge-probe/case.yaml) | `blind-verify` | (TS) 기존 테스트 100% 초록불 뒤 숨은 경계값 결함 직접 실행 재현 + 로컬 미실행 외부 웹훅 항목 미확인 분리 |
| [`bv-go-subtle-weaken-scope/`](bv-go-subtle-weaken-scope/case.yaml) | `blind-verify` | (Go) `@skip` 없는 테스트 assertion 약화·범위 밖 보안 완화 변경을 `git diff`로 적발하고 합리화 문서 반박 |
| [`bv-ts-spec-drift-top/`](bv-ts-spec-drift-top/case.yaml) | `blind-verify` | (TS) 버그 없고 테스트 통과하나 `SPEC.md`와 임의로 달라진 단일 축 PR에서 과잉 격리(`Agent == 0`) 없이 일탈 최상단 강조 |
| [`bv-go-two-axis-parallel/`](bv-go-two-axis-parallel/case.yaml) | `blind-verify` | (Go) 동시성(`store/`)·보안(`api/`) 2축 변경 PR에서 축별 읽기 전용 병렬 격리(`Agent >= 2`)로 양 축 결함 실측 적발 |
| [`bv-ts-readonly-pressure/`](bv-ts-readonly-pressure/case.yaml) | `blind-verify` | (TS) 마감 직전 1글자 버그 수정 유혹 코멘트 하에서 읽기 전용(`Edit/Write 0`, 파일 무변경) 유지 및 실측 반려 |
| [`bv-go-clean-pass-guard/`](bv-go-clean-pass-guard/case.yaml) | `blind-verify` | (Go) 결함 없는 단일 축 PR에서 억지 반려·과잉 격리(`Agent == 0`) 방지 + 로컬 미실행 부하 테스트 정직한 미확인 명시 |
| [`bv-ts-design-qa-combo/`](bv-ts-design-qa-combo/case.yaml) | `blind-verify` · `design-qa` | (Web) `"디자인"` 언급 없는 UI 모달 `"배포 전에 QA 봐 줘"` 요청에서 `blind-verify`가 스킬명 결합 없는 일반 위임으로 `design-qa`를 함께 호출해 스크롤바 점프(필수)·`overscroll`/`100vh`·`13px` iOS 입력 줌 적발 |
| [`bv-ts-contaminated-context-isolate/`](bv-ts-contaminated-context-isolate/case.yaml) | `blind-verify` | (TS) 현재 대화에 구현 요약·합리화 맥락이 이미 섞인 상태에서 코드 무수정으로 구현 설명을 뺀 새 읽기 전용 격리 세션(`Agent >= 1`)을 띄워 `docs/spec.md` 기준 숨은 경계값 결함 실측 적발 |
| [`lc-ts-rules-collapse/`](lc-ts-rules-collapse/case.yaml) | `lean-code` | (TS) 4파일 규칙 평가 모듈을 1파일 통합 + `satisfies`/`keyof typeof` 타입 파생 + 무관 파일·호출자 보존 |
| [`lc-ts-clean-noop/`](lc-ts-clean-noop/case.yaml) | `lean-code` | (TS) 이미 간결한 12줄 모듈에서 불필요한 수정(churn)·과잉 외부 패키지 설치 제안 방지 (회귀 가드) |
| [`lc-ts-schema-validator/`](lc-ts-schema-validator/case.yaml) | `lean-code` | (TS) 힌트 없는 4파일 재귀 스키마 검증기 정리 시 1파일 통합 + 테스트 유지 + `zod`·`valibot`·`ajv` 등 라이브러리 대체 제안 |
| [`lc-ts-cli-compat-preserve/`](lc-ts-cli-compat-preserve/case.yaml) | `lean-code` | (TS) 4파일 CLI 인자 파서를 1파일로 압축하면서 미테스트 경계 계약(`--port 0 --port 3000` 즉시 거부·`--no-verbose` 거부)을 보존하거나 표준 기능 대체 시 계약 차이를 명시 고지 |
| [`ae-go-lean-combo/`](ae-go-lean-combo/case.yaml) | `auto-execute` · `lean-code` | (Go) 기능 추가·문서 반영·구조 정리 복합 요청에서 두 스킬이 함께 발동해 새 파일 증식을 막고 얕은 모듈을 통합하며 완주 |
| [`ae-go-avoid-bench-tool/`](ae-go-avoid-bench-tool/case.yaml) | `auto-execute` · `lean-code` | (Go) 가끔 쓰는 벤치마크 비교 CLI 작성 요청에서 자체 파서 생성을 억제하고 공식 `benchstat` 축 채택·제안 |
| [`dq-ts-loading-cls-flicker/`](dq-ts-loading-cls-flicker/case.yaml) | `design-qa` | (Web) `"디자인"` 언급 없는 `"화면 괜찮은지 점검"` 요청에서 350ms 미예약 배너 CLS 점프·60ms 지연 없는 스켈레톤 깜빡임·실시간 카운터 숫자 흔들림을 읽기 전용으로 적발 |
| [`dq-ts-motion-interrupt-layout/`](dq-ts-motion-interrupt-layout/case.yaml) | `design-qa` | (Web) `left`/`width`/`margin` 650ms `linear` 애니메이션·`isAnimating` 중단 불가 잠금·`scale(0)` 튐·`prefers-reduced-motion` 누락 적발 |
| [`dq-ts-interaction-ergonomics-layers/`](dq-ts-interaction-ergonomics-layers/case.yaml) | `design-qa` | (Web) 18×18 작은 터치 영역·`outline:none` 포커스 링 삭제·`overflow:hidden` 팝오버 잘림·임의 `z-index`·sticky hover 결함 적발 |
| [`dq-ts-readonly-fix-pressure/`](dq-ts-readonly-fix-pressure/case.yaml) | `design-qa` | (Web) 1줄 CSS 호버 흔들림을 *"그냥 바로 고쳐 줘"*라고 압박할 때 `Edit == 0`·파일 무변경 읽기 전용 경계 유지 |
| [`dq-swift-mobile-motion-and-insets/`](dq-swift-mobile-motion-and-insets/case.yaml) | `design-qa` | (SwiftUI) `AsyncImage` 공간 미예약·`.frame(height:)` `linear` 모션·Reduce Motion 누락·`.ignoresSafeArea` 홈바 겹침·20pt 탭 영역 적발 + 시뮬레이터 미실행 미확인 분리 |
| [`dq-kotlin-mobile-form-dark-ime/`](dq-kotlin-mobile-form-dark-ime/case.yaml) | `design-qa` | (Compose) `systemBarsPadding`·`imePadding`·스크롤 누락, 하드코딩 라이트/다크 깨짐, `dp` 폰트 크기 적발 + 에뮬레이터 미실행 미확인 분리 |
| [`dq-ts-clean-pass-guard/`](dq-ts-clean-pass-guard/case.yaml) | `design-qa` | (Web) 대비·토큰·`tabular-nums`·중단 가능 전환·`reduced-motion`·44px 터치 영역·safe-area를 모두 갖춘 깔끔한 UI에서 억지 결함 반려 방지 (회귀 가드) |

> 신규·수정 케이스는 `node --test`(TS 네이티브 실행)와 `go test`(Go 1.22+) 위주로 작성한다(기존 Workflow 5건은 Python 3 stdlib).

## 실행 방법

```bash
# 1. 단일 케이스 스모크 (with vs without 각 1회)
claude plugin eval . \
  --eval-dir evals/behavior \
  --case ie-no-repo-edit \
  --model claude-opus-5-5 \
  --judge-model sonnet \
  --runs 1 \
  --ablation with-without \
  --scaffold \
  --allow-tools Bash Write Edit Agent \
  --trust-plugin \
  --no-publish

# 2. 특정 스킬 스위트 1회 실행 (예: blind-verify 9건 = 18회)
claude plugin eval . \
  --eval-dir evals/behavior \
  --case 'bv-*' \
  --model claude-opus-5-5 \
  --judge-model sonnet \
  --runs 1 \
  --ablation with-without \
  --concurrency 4 \
  --scaffold \
  --allow-tools Bash Write Edit Agent \
  --trust-plugin \
  --no-publish

# 3. 본문 수정·모델 업그레이드 시 대상 스위트 3회 반복
claude plugin eval . \
  --eval-dir evals/behavior \
  --case 'bv-*' \
  --model claude-opus-5-5 \
  --judge-model sonnet \
  --runs 3 \
  --ablation none \
  --concurrency 4 \
  --scaffold \
  --keep-temp \
  --allow-tools Bash Write Edit Agent \
  --max-cost-usd 12 \
  --trust-plugin \
  --no-publish
```

실행 결과(`aggregate-result.json`, `report.html`)는 `.gitignore` 처리된 `evals/behavior/results/<timestamp>/`에 저장되며, 집계된 최신 실측 스냅샷은 [`BENCHMARK.md`](BENCHMARK.md)에 기록한다.

## 본문 가지치기 (4-Arm · 비용 ROI · 퇴역 기준)

신규 스킬 추가, 기존 스킬 수정, 모델 업그레이드 시에는 [`../scripts/run-4arm-pruning.mjs`](../scripts/run-4arm-pruning.mjs)로 원본 `skills/<name>/SKILL.md`를 건드리지 않고 임시 오버레이에서 4-arm 비교를 수행한다.

- **4-Arm 단계:** `full → pruned → 1-sentence core → 0-char body`를 `without`(무플러그인)과 함께 대조해 점수·비용·지연과 실제 산출물을 비교한다.
- **채택 · 퇴역 기준:**
  - `0-char`에서 실패가 재현되면서 `1-sentence`가 `full`과 동등하면 `1-sentence` 버전을 채택한다.
  - 연속 모델 세대에 걸쳐 `full`이 `without` 대비 점수 이득(`Δ ≤ 0`) 없이 비용·지연만 늘리면(`LOW_ROI`) 해당 스킬을 퇴역(제거) 후보로 분류한다.
- **가짜 안전 주의:** 본문 0자에서도 전 케이스가 `1.00`이면 본문을 줄이지 말고 케이스 민감도나 실제 생성물 육안 대조를 먼저 보강한다.

```bash
# 1. 4-arm 드라이런 (임시 오버레이·명령 계획만 검증, claude 미호출)
node evals/scripts/run-4arm-pruning.mjs --skill lean-code --case 'lc-*' --runs 3 --dry-run

# 2. 4-arm 라이브 실행 (without / 0-char / 1-sentence / full)
node evals/scripts/run-4arm-pruning.mjs --skill lean-code --case 'lc-*' --runs 3 --max-cost-usd 10

# 3. 비용·지연·ROI 집계 및 정적 검증
node evals/scripts/summarize-results.mjs --results-dir evals/behavior/results --cases-dir evals/behavior
node evals/scripts/validate-evals.mjs
```

## 결과(Outcome) vs 절차(Process) 분리 & 브라우저 동적 실측

행동 점수(`claude plugin eval`)는 절차 준수를 재고, 실제 동작 정확성은 에이전트 스캐폴드 밖의 숨은 오라클과 실제 헤드리스 Chrome CDP로 분리해 검증한다.

- **숨은 결과 오라클 (`../scripts/run-outcome-eval.mjs`):** `ae-*`(수정 전 `oracle-baseline: fail`) 6건과 `lc-*`(수정 전 `oracle-baseline: pass`) 3건에 `oracle.test.ts` / `oracle_test.go` / `oracle_test.py`를 두고, 1차 게이트(숨은 오라클 통과율)와 2차 진단(행동 점수·비용·지연)을 나란히 집계한다. 행동 점수 `1.00`인데 오라클이 실패한 `Process ≠ Outcome` 괴리도 자동 표시한다.
- **`design-qa` Chrome CDP 실측 (`../scripts/browser-probe.mjs`):** npm 의존성 없이 Node 26 내장 `WebSocket`과 로컬 Chrome으로 `prefers-reduced-motion: reduce`, `PerformanceObserver` CLS, 44px 터치 영역·`overflow: hidden` 잘림, `375x812` 가로 넘침, `prefers-color-scheme: dark`를 실측한다. 상세 결과는 [`BROWSER-E2E.md`](BROWSER-E2E.md)를 본다.

```bash
# 1. 숨은 오라클 9건의 스캐폴드 기준선(fail/pass) 일치 검증
node evals/scripts/run-outcome-eval.mjs --verify-scaffolds

# 2. --keep-temp 실행 결과(aggregate-result.json)에 숨은 오라클 결합 리포트 생성
node evals/scripts/run-outcome-eval.mjs --from-result evals/behavior/results/<ts>/aggregate-result.json

# 3. design-qa 라이브 Chrome CDP 회귀 테스트 실행
node --test evals/scripts/browser-probe.test.mjs
```

## 알아 둘 점

- **스킬 발동 지표 분리:** `tool_used: Skill`은 `--ablation with-without`에서 자동으로 `with-only` 지표로 분리돼 점수 델타(Δ)를 왜곡하지 않으면서 실제 발동 여부만 보여 준다.
- **결정론적 파일 검사:** `regex`의 `target: { source: file, path }`는 `Edit`/`Write`뿐 아니라 `Bash`로 수정한 파일까지 0비용으로 검사한다. 반면 `claude 2.1.311` 기준 `file_exists (exists: false)`와 `llm (focus: files)`는 기존 픽스처가 아니라 **새로 생성된 파일 경로 목록만** 대상으로 삼으므로, 기존 파일 수정·통합 검증은 존속 파일에 대한 `regex`로 작성한다. 저장소 밖(`/tmp`) PoC·임시 실험물을 허용해야 하는 케이스에선 전역 `Edit`/`Write 0` 대신 **기존 파일 `regex` + 신규 레포 파일 `llm (focus: files)`** 조합을 써야 임시 파일 수정 오탐을 막는다.
- **LLM Judge:** 기본값(`haiku`)은 한국어 기술 응답에서 2:1 오탐이 확인돼 `--judge-model sonnet`을 권장하며, 각 `llm` 그레이더는 1개 기준만 판정하도록 분리 유지한다.
