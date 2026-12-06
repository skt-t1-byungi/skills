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
| [`rubric.md`](rubric.md) | `description` 가드레일(G1~G2)·사례 항목(D1~D10)과 본문 가지치기·퇴역 항목(B1~B6) |
| [`trigger/queries.json`](trigger/queries.json) | 5개 스킬 공용 문항 풀 (`expected_skill`: 스킬명 또는 `null`, 총 75건: 실제 입력 3건 · 합성 72건) |
| [`behavior/`](behavior/README.md) | 로드 후 금지선·연쇄 스위치·압축 효과를 검증하는 행동 평가 (`claude plugin eval`, 40개 케이스) |
| [`behavior/BENCHMARK.md`](behavior/BENCHMARK.md) | 온디스크 실측 점수·비용·지연·ROI 스냅샷 |
| [`behavior/BROWSER-E2E.md`](behavior/BROWSER-E2E.md) | `design-qa` 정적(샌드박스) vs 동적(로컬 헤드리스 Chrome CDP) 실측 트랙과 스냅샷 |
| [`scripts/`](scripts/) | 순수 Node stdlib 정적 검증(`validate-evals.mjs`) · 비용/ROI 집계(`summarize-results.mjs`) · 4-arm 가지치기 러너(`run-4arm-pruning.mjs`) · 숨은 결과 오라클 러너(`run-outcome-eval.mjs`) · Chrome CDP 프로브(`browser-probe.mjs`) |
| [`experiments/blind-verify-2x2/`](experiments/blind-verify-2x2/README.md) | `blind-verify` 맥락 격리 vs 본문 체크리스트 2×2 인과 실험 하네스(6개 심어진 결함) |
| [`experiments/pr-replay/`](experiments/pr-replay/README.md) | 저장소 중립 로컬 PR 리플레이 하네스(임시 detached worktree · 출력 경로 익명화) |
| [`RETIREMENT.md`](RETIREMENT.md) | 모델 세대·하네스 업그레이드 시 4-Gate 스킬 축소·퇴역 프로토콜 및 `auto-execute` 퇴역 로드맵 |

> 사례 추가 시 익명화·경계·승격 규칙은 루트 [AGENTS.md](../AGENTS.md)를 따른다.

## 개선 절차 (Red → Green)

1. 수정 전 현재 `SKILL.md`로 `run_eval.py`를 먼저 돌려 실패가 재현되는지 확인한다.
2. `description`을 고친 뒤 **5개 스킬 모두** 재평가해 교차 오발동·과발동과 [`rubric.md`](rubric.md) G1(길이 상한)을 점검한다.
3. 본문을 추가·수정한 뒤에는 [`scripts/run-4arm-pruning.mjs`](scripts/run-4arm-pruning.mjs)로 `without` / `0-char` / `1-sentence` / `full` 4-arm 단계 감축을 돌려 불필요한 부연을 걷어내고([`behavior/README.md`](behavior/README.md)), [`scripts/summarize-results.mjs`](scripts/summarize-results.mjs)로 비용·지연 ROI를 확인한다.
4. 커밋 전 `node evals/scripts/validate-evals.mjs`로 익명화·위계·`case.yaml` 정적 무결성을 확인하고, 평가로 인과가 확인됐거나 2건 이상 반복된 항목만 [`rubric.md`](rubric.md) 확정 규칙으로 승격한다.

## 트리거 평가 돌리기 (`skill-creator`)

Anthropic `skill-creator`의 `run_eval.py` · `run_loop.py`를 사용한다(스킬당 긍정·부정 각 8~10문항 권장).

> [!NOTE]
> **실제 vs 합성 비율:** 현재 `evals/trigger/queries.json`(75건)은 **실제 입력 3건(4.0%) · 합성 72건(96.0%)** 구성이다. 합성 문항은 경계 회귀 가드용이며, 실제 세션에서 미발동·오발동이 나오면 (1) `evals/cases/<id>.md`에 기대·실제·가설을 기록하고 (2) 회사·계정·경로·제품 문구를 익명화해 `queries.json`에 `"source": "실제 입력 (익명화)"`로 승격한 뒤 (3) `node evals/scripts/validate-evals.mjs`로 누출 없음을 검증한다.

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
