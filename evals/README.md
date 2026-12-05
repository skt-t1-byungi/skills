# evals

실제 실패 사례를 모아 스킬을 개선하고 회귀를 막는다.
사례 유형은 `trigger`(미발동·과발동·오발동)와 `behavior`(로드 후 본문 제약 위반·무효 지침)로 나누며, 각각의 자동 평가 도구를 둔다.

> [!IMPORTANT]
> 첫 턴 발동 문제는 바깥 장치(훅·앱 프롬프트) 대신 **`description`만으로** 고친다(플랫폼 중립).
> 구현 세션 중간의 블라인드 격리 호출(`auto-execute` → `blind-verify`)은 상위 스킬 본문 책임으로 남긴다.

## 구성

| 경로 | 내용 |
| :--- | :--- |
| [`cases/<id>.md`](cases/) | 실패 사례 1건 (기대·실제·가설까지만 기록, 해결책은 평가로 선택) |
| [`rubric.md`](rubric.md) | `description` 가드레일(G1~G2)·사례 항목(D1~D10)과 본문 가지치기 항목(B1~B5) |
| [`trigger/queries.json`](trigger/queries.json) | 4개 스킬 공용 문항 풀 (`expected_skill`: 스킬명 또는 `null`) |
| [`behavior/`](behavior/README.md) | 로드 후 금지선·연쇄 스위치·압축 효과를 검증하는 행동 평가 (`claude plugin eval`, 28개 케이스) |

> 사례 추가 시 익명화·경계·승격 규칙은 루트 [AGENTS.md](../AGENTS.md)를 따른다.

## 개선 절차 (Red → Green)

1. 수정 전 현재 `SKILL.md`로 `run_eval.py`를 먼저 돌려 실패가 재현되는지 확인한다.
2. `description`을 고친 뒤 **4개 스킬 모두** 재평가해 교차 오발동·과발동과 [`rubric.md`](rubric.md) G1(길이 상한)을 점검한다.
3. 본문을 추가·수정한 뒤에는 `claude plugin eval --ablation none --tag <skill>`로 본문 0자(`description`만 유지) 포함 단계 감축을 돌려 불필요한 부연을 걷어낸다([`behavior/README.md`](behavior/README.md)).
4. 평가로 인과가 확인됐거나 2건 이상 반복된 항목만 [`rubric.md`](rubric.md) 확정 규칙으로 승격한다.

## 트리거 평가 돌리기 (`skill-creator`)

Anthropic `skill-creator`의 `run_eval.py` · `run_loop.py`를 사용한다(스킬당 긍정·부정 각 8~10문항 권장).

```bash
SKILL=blind-verify
jq --arg s "$SKILL" '[.[] | {query, should_trigger: (.expected_skill == $s)}]' \
  evals/trigger/queries.json > "/tmp/${SKILL}.json"

# 저장소 밖 임시 폴더에서 실행 (루트 CLAUDE.md 간섭 방지, 병렬 충돌 방지를 위해 --num-workers 1 필수)
mkdir -p /tmp/eval-sandbox/.claude && cd /tmp/eval-sandbox
PYTHONPATH=<skill-creator 폴더> python3 -m scripts.run_eval \
  --eval-set "/tmp/${SKILL}.json" \
  --skill-path <이 저장소>/skills/$SKILL \
  --model <세션 모델 ID> --num-workers 1 --verbose
```

알아 둘 한계:

- **병렬 워커 충돌 (`--num-workers 1` 필수):** `run_eval.py` 기본값(`10`)은 같은 `.claude/commands/`에 동일 임시 스킬을 여러 개 동시에 만들어 다른 워커 사본이 불리면 미발동으로 오집계된다. 또한 저장소 루트에서 실행하면 `CLAUDE.md`가 개입하므로 저장소 밖 빈 폴더에서 실행한다.
- **첫 도구 호출만 본다.** 긴 작업 중간 시점은 독립 판정 문항으로 옮겨 재되, 연쇄 격리(`auto-execute` → `blind-verify`) 자체는 대체하지 못한다. 특정 파일 경로·PR 번호가 적힌 문항은 첫 도구로 `Read`·`Bash`를 먼저 불러 낮게 나올 수 있다.
- **설치된 스킬 간섭:** 임시 사본만 집계하므로 대상 스킬이 `~/.claude/skills`에 링크돼 있으면 미발동으로 잡힌다. 대상 스킬 링크만 잠시 빼고 나머지는 둔 채 재면 실제 경합 조건을 유지할 수 있다.
- **세션 환경 차이:** `claude -p`에는 데스크톱 앱의 작업자·세션 위임 안내가 실리지 않는다.
