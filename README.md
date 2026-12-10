# skills

> 프론티어 코딩 모델과 최신 에이전트 하네스를 위한 최소 스킬 모음.

<sub>[Principles](#principles) · [Workflow](#workflow) · [Craft](#craft) · [Install](#install)</sub>

```bash
npx skills add skt-t1-byungi/skills
```

## Principles

이 스킬들은 아래 두 전제 위에서 작동한다.

- **모델** (`Claude Opus 5.5+`, `Gemini 4 Neon+` 등): 긴 맥락을 유지하며 계획·도구 호출·오류 복구를 스스로 끝까지 해낸다.
- **하네스** (자동 압축 · 세션 검색 · 내장 태스크 · 격리 서브에이전트): 대화 압축과 작업 상태 추적을 기본 기능으로 맡는다.

상시 주입되는 저장소 컨텍스트 파일(`AGENTS.md`)에 불필요한 절차서를 얹으면 성공률 이득 없이 추론 비용만 평균 **20% 이상** 늘어난다([Gloaguen et al., 2026](https://arxiv.org/abs/2602.11988)). 선택 로드 스킬에 대한 직접 증명은 아니지만 같은 설계 동기를 따른다. 실제 개발 스킬 벤치마크([SWE-Skills-Bench, 2026](https://arxiv.org/abs/2603.15401))에서도 고정 템플릿 위주 스킬은 대부분 이득이 없고, 모델이 빠뜨리는 절차를 보완하는 스킬만 효과를 냈다. 이미 잘하는 일은 맡기고, 실제로 문제가 생기는 기본 습관만 짧게 바로잡는다.

| | 원칙 | 기준 |
| :-: | :--- | :--- |
| `01` | **행동을 바꾸는 제약만 남긴다** | 알아서 하는 절차를 적으면 추론 비용만 는다. 없어도 결과가 같으면 지운다([`evals/`](evals/)). |
| `02` | **역할을 섞지 않는다** | 한 세션에 설계·구현·검증이 섞이면 헛수고와 편향이 커진다. 한 가지 일만 맡고 필요할 때만 단방향으로 부른다. |
| `03` | **별도 상태 파일을 두지 않는다** | 진행 맥락은 하네스에, 남길 기록은 코드·문서·Git·PR에 맡긴다. |
| `04` | **표준 `SKILL.md` 하나로 쓴다** | 특정 클라이언트 전용 훅은 다른 환경으로 옮기기 어렵다. 꼭 필요한 환경 제약만 본문에 적는다. |

> [!NOTE]
> - **비용과 검증의 균형:** 짧은 `SKILL.md` 본문은 프롬프트 오버헤드를 줄이지만, 서브에이전트 격리는 편향 제거를 위해 추가 세션 토큰과 지연 시간을 감수하는 선택이다. [`evals/`](evals/)는 행동 규칙 준수 여부와 실제 결과물 검증을 구분해 다룬다.
> - **멀티모델 실측 범위:** [`evals/`](evals/) 활성 스킬 6종(28건)은 `claude-opus-5-5`와 `gemini-4-neon-high` 양 모델 기준선을 확보했다([`BENCHMARK.md`](evals/behavior/BENCHMARK.md) §6~§9). 다만 퇴역 규칙의 연속 세대 비교, 제3 모델 계열, 그리고 `agy 1.5.27 -p` 헤드리스 모드의 다중 병렬 서브에이전트 최종 종합은 `[미확인]`이다.
> - 맥락이 자주 끊기거나 자동 압축이 없는 환경에선 체크포인트나 상태 파일 같은 안전장치가 따로 필요하다.

## Skills

스킬은 두 층으로 나눴다. **Workflow**는 작업 흐름을 나누는 고정 3종이고, **Craft**는 결과물 품질을 끌어올리는 독립 스킬이다. 필요할 때만 **Workflow → Craft** 단방향으로 부른다.

### Workflow

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/workflow-dark.svg">
  <img alt="Workflow 스킬 구조" src="docs/workflow-light.svg">
</picture>

사람은 짧은 왕복이 빠르고 긴 작업이 느리지만, 코딩 에이전트는 반대다. 방향만 정해지면 긴 작업도 혼자 끝까지 밀고 간다. 그래서 *계획 → 구현 → 검증* 같은 고정 순서 대신, 방향이 분명하면 바로 `auto-execute`로 들어가고 불확실하거나 검증이 필요한 부분만 따로 떼어 낸다.

#### 01 · [`isolate-explore`](skills/isolate-explore/SKILL.md)

$$K \cdot C_{\text{full}} \gg K \cdot C_{\text{iso}} + C_{\text{full}}$$

방향이 덜 잡힌 채 레포부터 고치면 결정이 $K$번 바뀔 때마다 코드·테스트·문서를 매번 다시 고쳐야 한다($C_{\text{full}}$). 설계, 조사·비교, PoC처럼 애매하고 파급이 큰 일은 레포 밖에서 싸게 합의하고($C_{\text{iso}}$), 방향이 정해진 뒤 한 번에 반영한다.

#### 02 · [`auto-execute`](skills/auto-execute/SKILL.md)

$$C_{\text{stop}} > C_{\text{rollback}}$$

되돌릴 수 있는 작은 판단이나 실패마다 작업을 멈추면 맥락을 다시 맞추는 비용($C_{\text{stop}}$)이 롤백 비용($C_{\text{rollback}}$)보다 크다. `push` · PR · 배포처럼 되돌릴 수 없는 일만 미리 묻고, 확정된 구현·리팩터링·다단계 조율을 끝까지 마친다. 막힌 항목만 떼어 두고 나머지는 계속 진행하며, 검증에서 걸려도 스스로 고쳐 다시 확인한다.

#### 03 · [`blind-verify`](skills/blind-verify/SKILL.md)

> 시스템 프롬프트에 전문가 역할을 넣는 것만으로는 객관적 문제의 정확도가 일관되게 오르지 않는다.
> ([Zheng et al., Findings of EMNLP 2024](https://aclanthology.org/2024.findings-emnlp.888/))

구현 맥락이 남은 세션에선 자기 코드를 합리화하기 쉽다. 역할극 대신 구현 대화와 분리된 읽기 전용 세션에서, 구현자의 설명 없이 실제 결과물과 실행 증거만 직접 돌려 보고 따진다. PR 리뷰, 독립 QA, 배포 전 점검에 쓴다. 맥락 격리는 확증 편향을 줄일 뿐 단일 모델이 공유하는 맹점까지 없애지는 못하므로, 고위험 PR에서는 다른 모델로 `blind-verify`를 교차 실행하는 선택적 보완이 유효하다.

### Craft

#### [`lean-code`](skills/lean-code/SKILL.md)

모델은 요청을 성실히 코드로 풀려다 보니, 기존 도구·라이브러리로 끝날 일에도 자체 파일과 추상화를 쌓기 쉽다. 직접 짜기 전에 기존 도구·설정·검증된 라이브러리로 관리 코드 자체를 줄일 수 있는지 먼저 따지고, 남길 코드는 대상 언어·생태계 관용으로 압축한다.

| 사례 | 스킬 없이 | `lean-code` 적용 | 핵심 변화 |
| :--- | :--- | :--- | :--- |
| [Go 벤치마크 비교](examples/lean-code/go-benchcmp/) | Go 267줄 + Makefile | **Go 0줄** + Makefile | 자체 파서 대신 공식 `benchstat` 활용 |
| [TS CLI 인자 파서](examples/lean-code/ts-cli-args/) | 4파일 113줄 | **1파일 41줄** | 직접 토크나이저 대신 Node 내장 `parseArgs` |
| [TS 규칙 평가기](examples/lean-code/ts-rules/) | 4파일 106줄 | **1파일 62줄** | `OPS` 맵 · `satisfies` · `keyof typeof` 통합 |

전체 9건(TypeScript 5 · Go 4)의 실행 가능한 비교 코드는 [`examples/lean-code/`](examples/lean-code/)에서 볼 수 있다.

#### [`design-qa`](skills/design-qa/SKILL.md)

완성된 정지 화면 1장이나 코드 읽기만으로는 로딩 중 레이아웃 점프, 빠른 응답 스켈레톤 깜빡임, 중단 불가 모션, 다크모드·안전 영역·터치 영역 깨짐을 놓치기 쉽다. 주관적 브랜드·타이포그래피 심미성 평가가 아니라 **UI 동작·구현 완성도 QA**에 초점을 맞추며, 웹·모바일 공통 읽기 전용 관점에서 시간축 전환, 모션 감각, 인터랙션·시각 스트레스를 실측 근거와 미확인 항목으로 나눠 판정한다. 실제 화면 캡처·측정에 쓰는 로컬 헤드리스 브라우저 도구는 설치되는 `SKILL.md`와 별도 환경 구성이다.

#### [`adaptive-comm`](skills/adaptive-comm/SKILL.md)

보고 형식·순서 압박에 중대한 결함이 묻히거나, 여러 항목의 비중이 평평해지거나, 오래된 약어를 다시 찾아야 하는 상황을 줄이는 3문장(2불릿) 규칙이다. `npx skills add` 배포 호환과 단일 원본 유지를 위해 `skills/`에 두었지만, 다른 스킬과 달리 응답 도중에 작동해야 일관되므로 **본문을 상시 규칙 파일(`AGENTS.md`, `CLAUDE.md`, `~/.gemini/GEMINI.md`)에 직접 주입해 쓰는 방식을 권장**한다.

> [!NOTE]
> - **배포 방식 차이:** Round 4 실측에서 `SKILL.md` 목록 노출만으로는 `P2-B`(10분 뒤 배치) 일관성이 `1/2`로 낮았고(`Skill` 호출 `0/4`), 상시 규칙 주입은 `P1-B` `10/10` · `P2-B` `8/8`이었다.
> - **새 도메인 멀티모델 대조 (`AGENTS.md` 주입, `n=3`, `agy`):** 기본 2문장(`S2`)은 Pairs 1~3(6건, 72회)에서 `Claude Opus 5.5` `0.67 → 0.85 (+0.18, 토큰 중앙값 +1.9%)`, `Gemini 4 Neon` `0.75 → 1.00 (+0.25, 토큰 중앙값 +10.6%)`을 기록했으나 10건 혼합 심각도 트리아지(Pair 4) 분량 차등은 `0/6`이었다. 비례 어조·분량 1문장을 더한 `S2m`(현재 본문, `295`자)으로 Pair 4 통과율이 `without 2/12 → S2 3/11 → S2m 8/12`로 올랐고, Pairs 1~3 회귀 확인(`n=1`, 12회)은 양 모델 모두 `5/6 (0.93)`이었다.
> - 기존 `auto-execute`의 일괄 강조(`보고 맨 위에 크게`)는 중요도 비례 전달과 충돌하지 않도록 `그 판단을 알린다`로 완화했다.

## Install

```bash
# all skills
npx skills add skt-t1-byungi/skills

# single skill
npx skills add skt-t1-byungi/skills --skill isolate-explore
```

### Always-on rule 권장 적용 (`adaptive-comm`)

`adaptive-comm`은 일관된 적용을 위해 [`skills/adaptive-comm/SKILL.md`](skills/adaptive-comm/SKILL.md)의 frontmatter 아래 3문장 본문을 클라이언트별 상시 규칙 파일(`AGENTS.md`, `CLAUDE.md`, `~/.gemini/GEMINI.md`)에 복사하거나 참조해 사용하는 것을 권장한다.

<details>
<summary>수동 심볼릭 링크</summary>

```bash
for d in "$(pwd)"/skills/*/; do
  ln -s "${d%/}" "<agent-skills-dir>/$(basename "$d")"
done
```

</details>
