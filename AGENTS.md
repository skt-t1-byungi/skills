# AGENTS.md

공개 개인 스킬 저장소. 모든 변경은 [README.md](README.md) 원칙을 따른다.

## 스킬 추가·수정 시 (위계 · 가지치기 게이트)

- **위계 준수:** 세션 권한·흐름 경계가 아닌 품질·관점 교정 스킬은 2층(`Craft`)에 두고 1층(`Workflow`)을 역참조하지 않는다.
- **최소 시드 → 타깃 대조 (경량 게이트):** 방어 문구·예시를 미리 깔지 않고 최소 본문으로 시작한다. 기본 수정은 `node evals/scripts/validate-evals.mjs`와 영향 케이스 대상 `claude plugin eval` 및 `node evals/scripts/run-agy-eval.mjs`(기본 보조 모델 `gemini-4-neon-high`) `with-without` 대조로 검증하고, `0-char` · `1-sentence` 다중 암 절벽 가지치기는 대규모 구조 변경이나 모델 세대 교체 때만 수행한다(아카이브된 4-arm·2×2·브라우저 프로브 도구는 태그 `archive/eval-full-2026-12-07` / 커밋 `817f20ca` 보관). `1-sentence`가 `full`과 동등하면 `1-sentence`를 채택한다. 멀티모델 유지·퇴역은 **합집합 원칙**을 따른다 — 지원 모델 중 하나라도 의미 있는 이득(`Δ > 0`)이 있고 다른 모델에서 안전·클린 가드나 비용·토큰 ROI 기준을 깨지 않으면 유지하며, 퇴역(제거) 후보는 **모든** 지원 모델에서 연속 세대 동안 `Δ ≤ 0` & `LOW_ROI`가 반복될 때만 올린다.
- **가짜 안전 금지:** 본문 0자에서도 전부 통과하는 케이스만으로는 본문을 줄이지 않는다. 본문 0자에서 실패가 재현되는 케이스나 생성물 육안 대조를 확보한 뒤 가지치기한다.

## `evals/` 사례 추가 시

기존 사례([`evals/cases/`](evals/cases/))와 [`evals/trigger/queries.json`](evals/trigger/queries.json) 형식을 따르되, 아래 네 가지를 지키고 변경 뒤 `node evals/scripts/validate-evals.mjs`로 정적 검증을 통과시킨다.

- **익명화:** 회사·URL·계정·티켓뿐 아니라 **내부 파일·스크립트 경로, 심볼·이벤트명, 제품 UI 문구**까지 일반 표현으로 바꾼다.
- **언어 우선순위:** `examples/`와 신규·수정 `evals/` 코드는 **TypeScript(`node --test`) · Go(`go test`) 위주**(반반~TS 우세)로 작성한다.
- **경계 일치:** 문항의 요구 행동과 스킬 권한(`read-only` vs `read/write`)을 일치시키고, 세션 중간 연쇄 호출(`auto-execute` → `blind-verify`) 책임은 상위 본문에 둔다.
- **미검증 승격 금지:** 사후 가설은 [`evals/rubric.md`](evals/rubric.md)에 `[가설]`로만 두고, `run_eval.py` 검증 또는 2건 이상 반복 전엔 확정 규칙으로 올리지 않는다.
