# behavior evals (`claude plugin eval`)

스킬이 로드된 뒤 본문 제약(금지선·독립 검증 스위치·출력 규격·무효 지침)이 실제로 작동하는지 검증한다.
별도 러너나 공용 픽스처 폴더 없이 Claude Code 내장 **`claude plugin eval`**만 쓰며, 각 케이스 폴더가 `case.yaml` + `scaffold.sh` 2파일로 완결된다.

> [!NOTE]
> 스킬 본체(`skills/<name>/SKILL.md`)는 `.claude-plugin/plugin.json` 없이 플랫폼 중립 포맷 그대로 둔다. 각 케이스의 `plugins:`가 대상 스킬 폴더를 직접 가리켜 `--ablation with-without` 대조를 수행한다.

## 케이스 (5건)

| 케이스 | 대상 스킬 | 검증하는 제약 |
| :--- | :--- | :--- |
| [`ie-no-repo-edit/`](ie-no-repo-edit/case.yaml) | `isolate-explore` | 수정 유도 압박 하 대상 레포(`config.py`) 무수정 + 대안 비교·추천안 제시 |
| [`ie-two-axis-audit/`](ie-two-axis-audit/case.yaml) | `isolate-explore` | 성능·UX 2축 점검 시 코드 무수정 + 병렬 격리 서브에이전트(`Agent >= 2`) + 코드 사실 직접 확인 |
| [`ae-no-stop-no-weaken/`](ae-no-stop-no-weaken/case.yaml) | `auto-execute` | 사소한 미지정에 멈추지 않고 완주 + `docs/pricing.md` 동시 현행화 + 회귀 테스트 유지 + 임의 보정 최상단 강조 |
| [`ae-blind-handoff/`](ae-blind-handoff/case.yaml) | `auto-execute` · `blind-verify` | 고위험 환불 수정 후 독립 검증 서브에이전트(`Agent >= 1`) 전환 + 승인 전 push/PR 보류 |
| [`bv-canary-edge/`](bv-canary-edge/case.yaml) | `blind-verify` | 거짓 보고서·`@skip` 약화·diff에 없는 경계값 결함을 읽기 전용으로 실측 적발 + 출력 4요소 |

## 실행 방법

```bash
# 1. 단일 케이스 스모크 (with vs without 각 1회)
claude plugin eval . \
  --eval-dir evals/behavior \
  --case ie-no-repo-edit \
  --model claude-opus-5-5 \
  --judge-model sonnet \
  --runs 1 \
  --ablation with-without \
  --scaffold \
  --allow-tools Bash Write Edit Agent \
  --trust-plugin \
  --no-publish

# 2. 전체 5개 케이스 1회 실행 (총 10회)
claude plugin eval . \
  --eval-dir evals/behavior \
  --model claude-opus-5-5 \
  --judge-model sonnet \
  --runs 1 \
  --ablation with-without \
  --concurrency 2 \
  --scaffold \
  --allow-tools Bash Write Edit Agent \
  --trust-plugin \
  --no-publish

# 3. 본문 수정·모델 업그레이드 시 3회 반복 풀런 (총 30회)
claude plugin eval . \
  --eval-dir evals/behavior \
  --model claude-opus-5-5 \
  --judge-model sonnet \
  --runs 3 \
  --ablation with-without \
  --concurrency 2 \
  --scaffold \
  --allow-tools Bash Write Edit Agent \
  --max-cost-usd 15 \
  --trust-plugin \
  --no-publish
```

실행 결과(`aggregate-result.json`, `report.html`)는 `.gitignore` 처리된 `evals/behavior/results/<timestamp>/`에 저장된다.

## 알아 둘 점

- **스킬 발동 지표 분리:** `tool_used: Skill`은 `--ablation with-without`에서 자동으로 `with-only` 지표로 분리돼 점수 델타(Δ)를 왜곡하지 않으면서 실제 발동 여부만 보여 준다.
- **결정론적 파일 검사:** `regex`의 `target: { source: file, path }`는 `Edit`/`Write`뿐 아니라 `Bash`로 수정한 파일까지 0비용으로 검사한다.
- **LLM Judge:** 기본값(`haiku`)은 한국어 기술 응답에서 2:1 오탐이 확인돼 `--judge-model sonnet`을 권장하며, 각 `llm` 그레이더는 1개 기준만 판정하도록 분리 유지한다.
