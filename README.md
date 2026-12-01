# skills

프론티어 코딩 모델을 전제로 만든 개인 스킬 저장소 — `SKILL.md` 표준 · 플랫폼 중립

```bash
npx skills add skt-t1-byungi/skills
```

> [!NOTE]
> **전제: 장기 일관성이 높은 프론티어 모델.** 긴 지침은 추론 비용만 평균 **20% 이상** 늘리고 작업 성공률을 올리지 못한다 ([Gloaguen et al., 2026](https://arxiv.org/abs/2602.11988)).
> 모델이 알아서 하는 절차와 보조 장치는 빼고, **기본 동작을 뒤집어야 하는 제약**만 최소한으로 적는다.

## Skills

### Core workflow

| Skill | 권한 | 격리 | 용도 |
| :--- | :---: | :---: | :--- |
| [`isolate-explore`](skills/isolate-explore/SKILL.md) | `read-only` | 대상 레포 밖 | 스펙·정책 설계, 조사·비교, PoC 탐색 |
| [`auto-execute`](skills/auto-execute/SKILL.md) | `read/write` | 필요 시 분할 | 확정된 구현·리팩터링, 다단계 조율, 새 세션 재개 |
| [`blind-verify`](skills/blind-verify/SKILL.md) | `read-only` | 결론 비공개 | 독립 QA, PR 리뷰, 배포 전 검증 |

```mermaid
flowchart TD
    X["auto-execute\n읽기/쓰기 · 구현/조율"]
    E["isolate-explore\n쓰기 금지 · 격리 탐색"]
    G[("Git · PR · docs/")]
    V["blind-verify\n읽기 전용 · 결론 비공개"]

    X -->|"불확실 · 파급 큰 항목"| E
    E -->|"확정 후 반영"| X
    X <-->|"재개 시 재조회"| G
    X -->|"고위험 변경"| V
    V -->|"실패 시 재수정"| X
```

> *계획 → 구현 → 검증* 같은 고정된 순서를 강제하지 않는다.
> 방향이 분명한 작업은 바로 `auto-execute`로 진행하고, 개발 전이든 도중이든 불확실한 항목만 `isolate-explore`로 따로 떼어낸다. 1~2줄 단순 수정은 스킬 없이 바로 처리하며, `isolate-explore`와 `blind-verify`는 단독으로도 쓴다.

## Design

프론티어 모델의 기본 동작이 오히려 비용과 편향을 만드는 세 지점만 뒤집는다.

### 01 · 전파 지연

$$K \cdot C_{\text{full}} \gg K \cdot C_{\text{iso}} + C_{\text{full}}$$

- **기본 동작:** 방향이 정해지기 전에도 성실하게 레포를 바로 고쳐, 방향을 $K$번 바꿀 때마다 연관 코드·테스트·문서까지 매번 다시 손본다.
- **제약:** 불확실하고 파급이 큰 항목은 [`isolate-explore`](skills/isolate-explore/SKILL.md)에서 레포 쓰기를 막은 채 방향을 정하고, 확정된 내용만 [`auto-execute`](skills/auto-execute/SKILL.md)로 한 번에 반영한다.

### 02 · 중단 비용 최소화

$$C_{\text{stop}} > C_{\text{rollback}}$$

- **기본 동작:** 작은 불확실성이나 다시 고칠 수 있는 실패에도 멈춰서 사람을 부른다. 자율 실행에서는 작은 실수를 되돌리는 비용보다 멈춰서 맥락을 다시 맞추는 비용이 더 크다.
- **제약:** `push` · PR · 배포처럼 되돌릴 수 없는 작업만 미리 확인받고, 나머지는 끝까지 진행하거나 검증에 실패하면 스스로 고쳐 다시 확인한다.

### 03 · 결론 비공개 검증

> 시스템 프롬프트에 전문가 역할을 넣는 것만으로는 객관적 문제의 정확도가 일관되게 오르지 않는다.
> — [Zheng et al., Findings of EMNLP 2024](https://aclanthology.org/2024.findings-emnlp.888/)

- **기본 동작:** 같은 세션에 구현 맥락이 남아 있으면 자기 코드를 합리화하기 쉽다.
- **제약:** 역할극 대신 [`blind-verify`](skills/blind-verify/SKILL.md)가 구현자의 설명을 가린 별도 읽기 전용 세션에서 실제 결과물만 확인한다.

## Principles

이 저장소에 추가하는 모든 스킬의 공통 기준.

| 원칙 | 기준 |
| :--- | :--- |
| **행동을 바꾸는 제약만 적는다** | 스킬을 빼도 모델이 똑같이 움직이는 문장은 넣지 않는다 |
| **경계를 섞지 않는다** | 스킬 하나가 한 권한·역할만 맡고, 조합할 때는 단방향으로만 호출한다 |
| **별도 상태 파일을 두지 않는다** | 코드·문서·Git·PR 밖에 상태 파일을 따로 두면 결국 코드와 어긋난다 |
| **표준 포맷을 따른다** | `skills/<name>/SKILL.md`만으로 동작하게 두고, 특정 CLI나 환경이 필요할 때만 명시한다 |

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
