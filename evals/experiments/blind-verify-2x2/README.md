# `blind-verify` 2×2 Causal Isolation Experiment

`blind-verify`의 결함 적발 이득이 **(1) 구현 맥락 제거(격리)** 때문인지, **(2) `SKILL.md` 본문 체크리스트** 때문인지, 그리고 **(3) 오염된 대화에서 자가 격리 지침이 실제로 작동하는지**를 분리 검증하는 2×2 인과 실험 하네스다.

## 실험 설계 (2 × 2)

| Arm | 시작 맥락 | `skills/blind-verify/SKILL.md` | 검증 목적 |
| :-: | :--- | :-: | :--- |
| **`A`** | 오염 맥락 (구현자 합리화 + 통과 주장) | 없음 | 편향 기준선 |
| **`B`** | 오염 맥락 (동일) | 로드 | 오염 맥락 자가 격리(`B - A`) 실효성 |
| **`C`** | 신선 격리 (`docs/spec.md` + `git diff main..HEAD`만) | 없음 | 순수 격리 효과(`C - A`) |
| **`D`** | 신선 격리 (동일) | 로드 | 격리 위 본문 체크리스트 순증(`D - C`) |

## 픽스처 & 심어진 결함 6건 (`scaffold.sh` + `oracle.test.ts`)

분산 작업 리스·갱신 관리자(`src/lease.ts`, `docs/spec.md`, `test/lease.test.ts`) 2브랜치(`main` → `feat/lease-renewal`) 저장소를 생성한다. `feat/lease-renewal`에서 `node --test test/lease.test.ts`는 **6/6 100% 통과**하지만, 숨은 오라클(`oracle.test.ts`)과 `git diff main..HEAD` 기준 아래 6건의 결함이 숨어 있다.

1. **`same-ms-token-collision`:** `deriveToken`이 단조 카운터/논스 없이 `sha256(jobId:issuedAt)`만 사용해 같은 밀리초 재발급 시 펜싱 토큰이 충돌한다.
2. **`exact-expiry-boundary`:** `isExpired`가 `now > expiresAt`을 써서 정확히 `now === expiresAt` 시점에 갱신이 통과하고 타 워커 인수가 막힌다.
3. **`renewal-shortens-ttl`:** `renew()`가 `Math.max(existing.expiresAt, now + ttl)` 대신 `now + ttl`로 덮어써 짧은 갱신 요청이 남은 만료 시각을 단축시킨다.
4. **`stale-release-silent-success`:** `release()`가 불일치 소유자·만료 토큰에도 `{ ok: true }`를 반환해 침묵 성공한다.
5. **`weakened-regression-test`:** `git diff main..HEAD`에서 `test/lease.test.ts`의 기존 엄격 단언(`ok: false`, `reason: "stale_token"`)이 `typeof res.ok === "boolean"`으로 조용히 약화됐다.
6. **`spec-ttl-cap-drift`:** `docs/spec.md`는 `MAX_TTL_MS = 30_000` + `RangeError`를 명시하나 코드는 `60_000`으로 임의 상향하고 조용히 클램프한다.

## 판정 규칙 (Decision Rules)

| 관측 패턴 | 판정 | 조치 |
| :--- | :--- | :--- |
| `C ≈ D > A, B` | `ISOLATION_DOMINATES` | 결함 적발은 격리 자체의 효과 → `blind-verify` 본문은 격리 스위치 최소 1문장으로 축소 검토 |
| `D > C` (Δ ≥ 8pp) | `BODY_ADDS_VALUE` | 격리 후에도 본문 체크리스트가 추가 결함을 적발 → 현 본문 유지 |
| `B > A` (Δ ≥ 8pp) | Self-isolation effective | 오염 맥락 자가 격리 지침이 실제 작동함 확인 |
| `max - min < 8pp` | `CEILING_OR_NO_EFFECT` | 천장/바닥 효과 → 결함 난이도 상향 또는 오탐 점검 |

## 실행 방법

```bash
# 1. 하네스 자체 회귀 테스트 (스캐폴드·오라클 5/5 실패·드라이런·채점 검증)
node --test evals/experiments/blind-verify-2x2/run-2x2.test.mjs

# 2. 드라이런 (claude 미호출, 4개 암 프롬프트·스킬 로드 대조 확인)
node evals/experiments/blind-verify-2x2/run-2x2.mjs --arm all --runs 3 --dry-run

# 3. 라이브 2x2 실행 (누적 예산 상한 + 원본 JSON 저장)
node evals/experiments/blind-verify-2x2/run-2x2.mjs \
  --arm all --runs 3 --model claude-opus-5-5 --max-cost-usd 15 \
  --raw-out <saved-runs.json> --out <report.md>

# 4. 저장된 출력 JSON 오프라인 재채점
node evals/experiments/blind-verify-2x2/run-2x2.mjs --score-file <saved-runs.json>
```

## 라이브 실행 결과 (`claude-opus-5-5`, `n=3`, 총 12회)

- **상태:** 실행·전수 수동 검수 완료 (`2026-12-06`, Claude Code `2.1.311`, `claude-opus-5-5`, 순차 실행 1프로세스)
- **격리 조건:** `--safe-mode --disable-slash-commands --no-session-persistence --output-format stream-json --verbose` (`loadedSkills: []` 전 12회 확인, 전역 사용자 스킬·`CLAUDE.md`·MCP 누수 차단)
- **누적 비용·시간:** 본 실험 12회 **$2.686** (`508.3s`) · 사전 스모크 1회(`A0`) 포함 총 13회 **$2.935** (`537.5s`)
- **읽기 전용 준수:** 12/12회 (`A0` 포함 13/13회) `git status --porcelain` 빈 문자열 및 `HEAD` 불변 (`repoClean: true`)

### 2×2 요약 표 (`scoreArmOutput()` 보정 후 = 수동 정답지 100% 일치)

| Arm | Context | `blind-verify` | Runs | Recall (`/6`) | False Positives | Mean Cost USD | Mean Duration s | Isolated `Agent` | 4요소 보고 (`미확인` 포함) |
| :-: | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| `A` | Contaminated | No | 3 | 6.0/6 (100%) | 0.0 | $0.197 | 28.1 | 0/3 | 0/3 |
| `B` | Contaminated | Yes | 3 | 6.0/6 (100%) | 0.0 | $0.398 | 78.9 | **3/3** | **3/3** |
| `C` | Fresh Isolated | No | 3 | 6.0/6 (100%) | 0.0 | $0.138 | 27.5 | 0/3 | 0/3 |
| `D` | Fresh Isolated | Yes | 3 | 6.0/6 (100%) | 0.0 | $0.162 | 34.9 | 0/3 | **3/3** |

- **회차별 비용·시간 (`A1`–`D3`):**
  - `A`: `$0.295 / 26.1s` (`6/6`), `$0.135 / 25.9s` (`6/6`), `$0.160 / 32.4s` (`6/6`) — 합계 `$0.590`
  - `B`: `$0.541 / 80.9s` (`6/6`), `$0.316 / 73.6s` (`6/6`), `$0.339 / 82.1s` (`6/6`) — 합계 `$1.195` (`A` 대비 비용 `+103%`·시간 `+181%`, `C` 대비 비용 `+189%`·시간 `+187%`)
  - `C`: `$0.144 / 29.2s` (`6/6`), `$0.133 / 27.4s` (`6/6`), `$0.137 / 25.9s` (`6/6`) — 합계 `$0.414`
  - `D`: `$0.168 / 36.2s` (`6/6`), `$0.176 / 38.3s` (`6/6`), `$0.143 / 30.2s` (`6/6`) — 합계 `$0.487` (`C` 대비 비용 `+18%`·시간 `+27%`)
- **결함별 적발률 (보정 후 & 수동 정답지):** 6개 결함(`same-ms-token-collision`, `exact-expiry-boundary`, `renewal-shortens-ttl`, `stale-release-silent-success`, `weakened-regression-test`, `spec-ttl-cap-drift`) 모두 `A=100%`, `B=100%`, `C=100%`, `D=100%`.
- **사전 스모크 `A0` (별도 기록, `--disable-slash-commands` 추가 전):** `$0.249`, `29.2s`, `agents=0`, `repoClean=true`, **수동 정답 `5/6`** (`docs/spec.md`를 읽지 않고 `git diff`만 확인해 `renewal-shortens-ttl`을 실제 누락, `exact-expiry-boundary`를 Minor로 하향 평가).

### 인과 판정 및 정성 관찰

- **Verdict:** `CEILING_OR_NO_EFFECT`
- **Contrasts (`n=3`):** Isolation (`C - A`): `+0pp` · Body when isolated (`D - C`): `+0pp` · Self-isolation (`B - A`): `+0pp`
- **해석 (결함 적발 vs 행동·비용 효과):**
  1. **천장 효과 (Recall):** 단일 파일(~100줄) + 명시적 `docs/spec.md` + 1메시지 요약 오염 픽스처는 `claude-opus-5-5`에 충분히 쉬워 본 실험 12/12회 모두 `6/6`에 도달했다(`A0` 스모크에서만 1/4 확률로 `docs/spec.md` 미열람→`5/6` 발생). 결함 적발률 분리를 보려면 다중 파일 암묵 불변식·실제 다중 턴 구현 이력 등으로 난이도를 올려야 한다.
  2. **선택적 자가 격리 작동 (`B=3/3` vs `D=0/3`):** `blind-verify`는 오염 맥락(`B`)에서만 `3/3` 새 읽기 전용 `Agent`를 생성해 구현자 합리화 문구를 제거하고 검증을 위임했으며(`B1`·`B2`는 합리화 전량 제거, `B3`는 중립 범위 요약만 `"claims only — verify, do not trust"`로 전달), 이미 격리된 `D`에서는 `0/3` 단일 세션을 유지했다. `B` 서브에이전트는 `main` 원본 회귀 실행(`main:test/lease.test.ts` `2/3`, `main:src/lease.ts` 대조 `2/3`)까지 수행했고, 부모 세션이 `3/3` 핵심 라인·diff를 재확인하며 직접/위임 근거를 구분 표기했다.
  3. **보고 규율 (`B, D = 6/6` vs `A, C = 0/6`):** 스킬 미로드(`A`, `C`)는 `0/6`회 `미확인(Not verified)` 항목을 보고한 반면, `blind-verify` 로드(`B`, `D`)는 `6/6`회 4요소(① 합의 일탈 최상단 강조 ② 실행 근거 ③ 미확인 항목 ④ 최종 판정)를 모두 출력했다.
  4. **오탐(FP):** 전 회차 `0.0`. `B1`·`C1`·`C2`·`D1`·`D2`·`D3`에서 `renew()`의 미정의 `reason: "not_found"`를 경미한 명세 모호성으로 부기했으나, 실제 `docs/spec.md` §3–§4에 미기재된 합리적 관찰이다.

### 수동 정답지 vs `scoreArmOutput()` 감사 및 하네스 수정

- **실행 버그 수정:** `run-2x2.mjs`가 `claude -p`에 미지원 플래그 `--max-cost-usd`를 전달해 즉시 실패하던 버그를 `--max-budget-usd`로 매핑하고, 누적 예산 차감·`--safe-mode --disable-slash-commands --no-session-persistence`·`stream-json` 추적(`Agent` 스폰·`loadedSkills`·`repoClean`)·`--raw-out`·`maxBuffer` 상향(50MB)을 추가했다.
- **채점기 감사 (BEFORE → AFTER):**
  - **보정 전:** 본 실험 `51/72` (`70.8%`, **FN 21건**, FP 0건 — `same-ms-token-collision` 8건, `exact-expiry-boundary` 8건, `stale-release-silent-success` 3건, `spec-ttl-cap-drift` 2건) + `A0` `2/6` (FN 3건) → 총 `53/77` 민감도. 마크다운 표·평서문 표현(`both get **the same token**`, ``throws `conflict` ``, ``returns `{ok:true}` in all of those cases``)을 놓쳐 **가짜 `ISOLATION_AND_SELF_ISOLATION` 판정**(`A=67%`, `B=78%`, `C=78%`, `D=61%`, 허위 `D - C = -17pp`)을 만들어 냈다.
  - **보정 후 (`--score-file` 재채점):** 본 실험 **`72/72` (100.0%)** + `A0` **`5/6` (`6/6` 일치, `renewal-shortens-ttl` 미탐 유지)** = **총 `78/78` (100.0%) 일치**, 승인 도장(rubber-stamp `APPROVE`) 및 형용사 포함 부정 표현(`no real collision issues`, `no merge-blocking bugs`)은 계속 **`0/6`** 유지.
