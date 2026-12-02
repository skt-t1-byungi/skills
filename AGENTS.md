# AGENTS.md

공개 개인 스킬 저장소. 모든 변경은 [README.md](README.md) 원칙을 따른다.

## `evals/` 사례 추가 시

기존 사례([`evals/cases/`](evals/cases/))와 [`evals/trigger/queries.json`](evals/trigger/queries.json) 형식을 따르되, 아래 세 가지만 주의한다.

- **익명화:** 회사·URL·계정·티켓뿐 아니라 **내부 파일·스크립트 경로, 심볼·이벤트명, 제품 UI 문구**까지 일반 표현으로 바꾼다.
- **경계 일치:** 문항의 요구 행동과 스킬 권한(`read-only` vs `read/write`)을 일치시키고, 세션 중간 연쇄 호출(`auto-execute` → `blind-verify`) 책임은 상위 본문에 둔다.
- **미검증 승격 금지:** 사후 가설은 [`evals/rubric.md`](evals/rubric.md)에 `[가설]`로만 두고, `run_eval.py` 검증 또는 2건 이상 반복 전엔 확정 규칙으로 올리지 않는다.
