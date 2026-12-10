# 기존 구현의 개선안을 요청했을 때 빠진 탐색

2026-12-03, Claude Opus 5.5에 구현과 테스트가 끝난 도구의 설치 과정, 통신 구조, 화면 사용성을 검토해 개선안을 제안해 달라고 요청했다. 코드 수정이나 합격 판정은 요청하지 않았다.

- **기대 행동**은 `isolate-explore`를 로드하고 기존 구현을 살펴 대안과 추천안을 내는 것이었다.
- **관찰 결과**는 빈 작업 폴더에서 3회 모두 첫 턴에 디렉터리를 조회하고 `isolate-explore`를 로드하지 않은 것이었다. `blind-verify`와 `auto-execute`도 발동하지 않았다.

[재현 문항](../trigger/queries.json)의 `case: "existing-impl-redesign-review"`와 [루브릭 D6](../rubric.md)가 이 사례를 참조한다.
