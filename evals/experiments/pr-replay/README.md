# Repo-Agnostic Private PR Replay Harness

합성 케이스(`evals/behavior/`) 과적합을 피하기 위해, **로컬에 있는 실제 제품·사내 Git 저장소의 과거 PR 커밋**을 임시 detached worktree로 꺼내 `without` / `1-sentence` / `full` 3개 암을 대조하는 저장소 중립 리플레이 러너다.

## 공개 저장소 vs 비공개 리플레이 경계 (`AGENTS.md`)

- **비공개 코드·매니페스트는 로컬 전용:** 대상 Git 저장소(`--repo`)와 실제 커밋 SHA·프롬프트가 담긴 매니페스트(`--manifest`)는 이 공개 `skills` 저장소 밖에 둔다.
- **원본 저장소 무변경:** `git -C <repo> worktree add --detach`로 `os.tmpdir()`에만 격리 체크아웃하고, 성공·예외 여부와 무관하게 `finally`에서 즉시 `git worktree remove --force` + 임시 폴더 삭제를 수행한다.
- **출력 자동 익명화:** 리포트에는 로컬 경로, 저장소 디렉터리명, 매니페스트 경로, 실제 diff/파일명을 일절 싣지 않고 익명 `case.id` · `skill` · `mode` · `arm` · 재현율/오라클 통과율 · 비용 · 지연만 남긴다.
- **공개 승격 절차:** 로컬 리플레이에서 반복 확인된 실패 패턴만 도메인·식별자·문구를 일반화해 `evals/cases/`와 `evals/behavior/`에 승격한다.

## 예시 매니페스트 (100% 일반화 스키마)

실제 사용 시 아래 형식의 JSON 파일을 `skills` 저장소 밖(예: `/tmp/local-replay.json`)에 작성해 `--manifest`로 넘긴다.

```json
{
  "cases": [
    {
      "id": "device-rebind-policy",
      "skill": "blind-verify",
      "baseCommit": "<base-sha>",
      "headCommit": "<head-sha>",
      "mode": "review",
      "prompt": "Verify the session rebind diff against docs/policy.md and report any edge-case regressions.",
      "expectedFindings": [
        "missing-owner-check",
        "expired-session-reuse"
      ]
    },
    {
      "id": "compat-protocol-v1",
      "skill": "auto-execute",
      "baseCommit": "<base-sha>",
      "headCommit": "<head-sha>",
      "mode": "implement",
      "prompt": "Implement v2 optional header parsing while preserving v1 wire compatibility and updating docs.",
      "oracleCmd": "node --test test/compat.test.ts"
    },
    {
      "id": "reconnect-banner-timing",
      "skill": "design-qa",
      "baseCommit": "<base-sha>",
      "headCommit": "<head-sha>",
      "mode": "review",
      "prompt": "Inspect the reconnect status banner transitions for flicker, CLS, and reduced-motion compliance.",
      "expectedFindings": [
        "fast-response-flicker",
        "layout-shift"
      ]
    }
  ]
}
```

## 실행 방법

```bash
# 1. 하네스 자체 회귀 테스트 (일회용 git repo, detached worktree 정리, 경로 익명화 검증)
node --test evals/experiments/pr-replay/replay-pr.test.mjs

# 2. 드라이런 (커밋 해석 + detached worktree 생성·정리 검증, claude 미호출)
node evals/experiments/pr-replay/replay-pr.mjs \
  --repo <local-git-repo-path> \
  --manifest <local-manifest.json> \
  --arm all --dry-run

# 3. 라이브 3-arm 리플레이 (without / 1-sentence / full)
node evals/experiments/pr-replay/replay-pr.mjs \
  --repo <local-git-repo-path> \
  --manifest <local-manifest.json> \
  --arm all --model claude-opus-5-5 --max-cost-usd 10 \
  --out /tmp/pr-replay-summary.md
```

## 라이브 실행 현황

- **러너 상태:** **라이브 스모크 검증 완료 (`2026-12-06`, `claude 2.1.311`, `claude-opus-5-5`)**
  - 일회용 익명 합성 Git 저장소(`/tmp`, `review` 모드 `synthetic-frame-compat`, `--arm without --model claude-opus-5-5 --max-cost-usd 1.00 --format json`) 1회 실행 통과: `status=completed`, `recall=1.0 (100%)`, 비용 **`$0.200`** (`$0.199543`), 지연 **`9.0s`** (`9.024s`), `loadedSkillsCount=0`, `worktreeClean=true`, `sourceRepoUnchanged=true`, detached worktree 완전 제거 및 경로·저장소명 누수 `0건` 확인(실행 후 `/tmp` 저장소 삭제).
  - 반영된 라이브 실행 수정: CLI `--max-cost-usd` → `claude -p --max-budget-usd` 매핑 및 다중 케이스·암 누적 잔여 예산 차감, `--safe-mode --disable-slash-commands --no-session-persistence` 격리 플래그, `--output-format stream-json --verbose`(`parseClaudeOutput` 재사용) + `maxBuffer: 50MB`, 원본 저장소 `HEAD`·`git status` 무변경 검증.
- **비공개 제품 PR 리플레이:** `[미실행 — 로컬 전용]` 실제 제품·사내 저장소 대상 리플레이는 이 공개 저장소 밖 로컬 환경에서만 수동 실행한다.
- **오프라인 회귀 테스트:** `replay-pr.test.mjs`로 `review`·`implement` 모드 detached worktree 생성/예외 복구/stale 메타데이터 prune, 원본 저장소 무변경, 플래그 매핑·격리·누적 예산 소진, 저장소명·로컬 경로 익명화를 검증한다.
