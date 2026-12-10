# skills

코딩 에이전트의 작업 흐름과 결과물 품질을 다듬는 스킬 6종. 필요한 스킬만 골라 설치할 수 있다.

```bash
npx skills add skt-t1-byungi/skills
```

## Principles

모델과 하네스가 이미 맡는 절차는 생략하고, 실제 실패를 줄이는 지침만 남긴다. 진행 상태를 별도 파일에 기록하지 않으며, 설치에는 클라이언트 전용 훅 없이 표준 `SKILL.md`를 쓴다. 자동 압축이나 세션 복원이 없는 환경에서는 진행 상태를 따로 관리해야 할 수 있다.

## Skills

### Workflow

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/workflow-dark.svg">
  <img alt="방향이 정해지면 구현하고, 미결정 사항은 탐색하며 독립 검증이 필요한 일은 새 세션에 맡긴다" src="docs/workflow-light.svg">
</picture>

| 이럴 때 | 스킬 |
| --- | --- |
| 정책·설계가 열려 있거나 기존 구현의 개선 방향을 비교할 때 | [isolate-explore](skills/isolate-explore/SKILL.md)로 대상 저장소 밖에서 실험하고 추천안을 정한다. |
| 방향이 정해진 구현·수정·위임 작업을 끝낼 때 | [auto-execute](skills/auto-execute/SKILL.md)로 테스트와 문서까지 마친다. 원격 반영은 승인 후 진행한다. |
| PR이나 배포 전에 구현 결과를 독립적으로 확인할 때 | [blind-verify](skills/blind-verify/SKILL.md)로 구현 대화와 분리한 읽기 전용 세션에서 직접 검증한다. |

### Craft

Workflow 스킬은 필요할 때 Craft 스킬을 부른다. Craft 스킬은 단독으로도 쓸 수 있다.

| 스킬 | 용도 |
| --- | --- |
| [lean-code](skills/lean-code/SKILL.md) | 외부 동작을 유지하면서 자체 코드를 표준 기능이나 기존 도구로 줄인다. [실행 가능한 비교 예시](examples/lean-code/)에 Go의 `benchstat`과 Node의 `parseArgs` 적용 사례가 있다. |
| [design-qa](skills/design-qa/SKILL.md) | 실제 UI를 조작해 로딩 중 깜빡임, 레이아웃 이동, 모션과 접근성 문제를 확인한다. 화면 측정 도구는 별도로 준비한다. |
| [adaptive-comm](skills/adaptive-comm/SKILL.md) | 중요한 결함을 먼저 알리고, 항목의 중요도와 독자가 기억하는 맥락에 맞춰 설명한다. 응답 도중에도 적용되도록 상시 규칙으로 쓰는 방식을 권장한다. |

## Install

```bash
# 한 스킬만 설치
npx skills add skt-t1-byungi/skills --skill lean-code
```

`adaptive-comm`을 상시 적용하려면 [스킬 본문](skills/adaptive-comm/SKILL.md)에서 YAML 헤더를 제외하고 `AGENTS.md`, `CLAUDE.md` 또는 `~/.gemini/GEMINI.md`에 복사하거나 참조한다.

<details>
<summary>로컬 체크아웃에서 심볼릭 링크로 설치</summary>

```bash
for d in "$(pwd)"/skills/*/; do
  ln -s "${d%/}" "<agent-skills-dir>/$(basename "$d")"
done
```

</details>

## 개발과 검증

[평가 실행법](evals/) · [스킬 수정 기준](evals/rubric.md) · [두 모델의 측정 결과와 한계](evals/behavior/BENCHMARK.md)
