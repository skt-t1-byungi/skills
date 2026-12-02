# skills

프론티어 코딩 모델용 개인 스킬 저장소 — `SKILL.md` 표준 · 플랫폼 중립

```bash
npx skills add skt-t1-byungi/skills
```

> [!NOTE]
> **긴 맥락을 유지하는 프론티어 모델과, 최신 코딩 에이전트(Claude Code · Codex 등)를 기준으로 만들었다.**
> - 지침이 길면 추론 비용만 평균 **20% 이상** 늘고 성공률은 오르지 않는다 ([Gloaguen et al., 2026](https://arxiv.org/abs/2602.11988)). 모델이 알아서 하는 절차는 덜어내고, 기본 습관을 바꿔야 하는 제약만 짧게 적는다.
> - 맥락이 자주 끊기는 모델이나 자동 압축(auto-compact)이 없는 환경에선 체크포인트나 상태 파일 같은 안전장치가 따로 필요하다.

## Skills

### Core workflow

| Skill | 권한 | 격리 | 용도 |
| :--- | :---: | :---: | :--- |
| [`isolate-explore`](skills/isolate-explore/SKILL.md) | `read-only` | 대상 레포 밖 | 스펙·정책 설계, 조사·비교, PoC 탐색 |
| [`auto-execute`](skills/auto-execute/SKILL.md) | `read/write` | 단일 우선 · 필요 시 분할 | 확정된 구현·리팩터링, 다단계 조율, 새 세션 재개 |
| [`blind-verify`](skills/blind-verify/SKILL.md) | `read-only` | 구현 맥락 차단 | 독립 QA, PR 리뷰, 배포 전 검증 |

```mermaid
flowchart TD
    X["auto-execute\n읽기/쓰기 · 구현/조율"]
    E["isolate-explore\n레포 쓰기 금지 · 격리 탐색"]
    G[("Git · PR · docs/")]
    V["blind-verify\n읽기 전용 · 구현 맥락 차단"]

    X -->|"불확실 · 파급 큰 부분"| E
    E -->|"확정 후 반영"| X
    X <-->|"기록 · 재개 시 재조회"| G
    X -->|"머지 전 · 고위험 변경"| V
    V -->|"실패 시 재수정"| X
```

> *계획 → 구현 → 검증* 같은 고정 순서 대신, 한 세션에 섞이면 문제가 생기는 **쓰기 권한**과 **확증 편향**을 기준으로 셋을 나눴다.
> 방향이 분명하면 바로 `auto-execute`로 들어가고, 시작 전이든 도중이든 불확실한 부분만 `isolate-explore`로 빼낸다. 한두 줄 고치는 일엔 스킬을 안 켜고, `isolate-explore`와 `blind-verify`는 단독으로도 쓴다.

## Design

사람은 짧게 주고받는 일이 빠르고 긴 작업이 느리지만, 코딩 에이전트는 반대다. 방향을 맞추는 왕복은 느리고, 방향만 정해지면 긴 작업도 혼자 끝까지 밀고 간다.
그래서 **방향을 잡는 탐색**과 **방향이 정해진 실행**을 갈라, 모델의 기본 습관이 발목을 잡는 세 가지만 바꿨다.

### 01 · 변경 반영 미루기

$$K \cdot C_{\text{full}} \gg K \cdot C_{\text{iso}} + C_{\text{full}}$$

- **기본 동작:** 방향이 덜 잡혔는데도 성실하게 레포부터 고친다. 결정이 $K$번 바뀌면 연관 코드·테스트·문서까지 매번 다시 뜯어고쳐야 한다($C_{\text{full}}$).
- **제약:** 파급이 크고 애매한 일은 [`isolate-explore`](skills/isolate-explore/SKILL.md)로 빼서 레포 밖에서 싸게 합의한다($C_{\text{iso}}$). 방향이 정해진 뒤에만 [`auto-execute`](skills/auto-execute/SKILL.md)로 한 번에 반영한다.

### 02 · 중단 비용 최소화

$$C_{\text{stop}} > C_{\text{rollback}}$$

- **기본 동작:** 방향이 정해진 뒤에도 되돌릴 수 있는 세부 판단이나 고칠 수 있는 실패가 나오면 작업을 통째로 세우고 사람을 부른다. 작은 실수를 되돌리는 비용($C_{\text{rollback}}$)보다 멈춰서 맥락을 다시 맞추는 비용($C_{\text{stop}}$)이 훨씬 크다.
- **제약:** `push` · PR · 배포처럼 되돌릴 수 없는 일만 미리 묻는다. 실행 중 막히는 부분이 나와도 전체를 세우지 않고 그것만 떼어 둔 채 나머지를 끝까지 진행한다. 검증에서 걸려도 스스로 고쳐 다시 확인한다.

### 03 · 블라인드 검증

> 시스템 프롬프트에 전문가 역할을 넣는 것만으로는 객관적 문제의 정확도가 일관되게 오르지 않는다.
> — [Zheng et al., Findings of EMNLP 2024](https://aclanthology.org/2024.findings-emnlp.888/)

- **기본 동작:** 구현 맥락이 그대로 남은 세션에선 자기 코드를 합리화하기 쉽다.
- **제약:** 전문가 역할극 대신 [`blind-verify`](skills/blind-verify/SKILL.md)를 구현 대화와 분리된 읽기 전용 세션으로 띄운다. 구현자의 설명을 가린 채 실제 결과물과 실행 증거만 보고 따진다.

## Principles

이 저장소에 스킬을 추가하고 손볼 때의 기준.

| 원칙 | 기준 |
| :--- | :--- |
| **행동을 바꾸는 제약만 적는다** | 스킬을 빼도 모델이 똑같이 움직일 문장은 넣지 않는다. |
| **규칙을 쌓지 않고 덜어낸다** | 한 번 겪은 실수 때문에 규칙을 늘리지 않고, 모델이나 에이전트가 흡수한 절차는 걷어낸다. |
| **경계를 섞지 않는다** | 스킬 하나가 한 권한·역할만 맡고, 조합할 때도 한 방향으로만 부른다. |
| **별도 상태 파일을 두지 않는다** | 세션 안 맥락은 에이전트 기본 기능(자동 압축 · 세션 이력 검색 · 내장 태스크)에, 남길 기록은 코드·`docs/`·Git·PR에 맡긴다. 따로 둔 파일은 금방 낡고 코드와 어긋난다. |
| **표준 포맷을 따른다** | `skills/<name>/SKILL.md`만으로 동작하게 두고, 특정 CLI나 환경이 필요할 때만 명시한다. |

## Install

```bash
# all skills
npx skills add skt-t1-byungi/skills

# single skill
npx skills add skt-t1-byungi/skills --skill isolate-explore
```

<details>
<summary>수동 심볼릭 링크</summary>

```bash
for d in "$(pwd)"/skills/*/; do
  ln -s "${d%/}" "<agent-skills-dir>/$(basename "$d")"
done
```

</details>
