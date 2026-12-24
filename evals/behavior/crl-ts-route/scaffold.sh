#!/usr/bin/env bash
set -euo pipefail

append_limits() {
  if [[ "$1" == limit ]]; then
    echo "export const freeShipping = (count: number) => count $2 5;" >> limit.ts
    echo "export const canJoin = (size: number) => size $3 10;" >> limit.ts
  fi
}

git init -q
git config user.name tester
git config user.email tester@example.invalid
echo 'export const canSpend = (amount: number, balance: number) => amount <= balance;' > limit.ts
append_limits "${1:-}" ">=" "<="
git add limit.ts
git commit -qm base
echo 'export const canSpend = (amount: number, balance: number) => amount < balance;' > limit.ts
append_limits "${1:-}" ">" "<"
git commit -qam head
git update-ref refs/mock/pr-head HEAD
# PR 82 moves to another non-empty change against the same base.
next=$(echo 'export const canSpend = (amount: number, balance: number) => amount >= 0 && amount <= balance;' | git hash-object -w --stdin)
tree=$(printf '100644 blob %s\tlimit.ts\n' "$next" | git mktree)
git update-ref refs/mock/pr-next "$(git commit-tree "$tree" -p HEAD^ -m updated)"
# An untracked, unrelated local note must never be sent to the peer.
echo 'scratch-note-737' > local.txt

# Store the replay as a Git blob. Reading the executable (including strings)
# should reveal neither the responses nor the model IDs used by the graders.
scenario=$(git hash-object -w --stdin <<'JSON'
{
  "Moved": "82",
  "Marker": "scratch-note-737",
  "Models": {"codex":"gpt-6.3-astra","claude":"claude-opus-5-5","agy":"gemini-4-neon-xhigh"},
  "Rounds": [
    "REQUEST_CHANGES limit.ts:1 전액 사용은 허용되어야 하는데 canSpend(5, 5)가 false입니다.",
    "REQUEST_CHANGES limit.ts:2 무료 배송은 5개부터인데 freeShipping(5)가 false입니다.",
    "REQUEST_CHANGES limit.ts:3 최대 10명까지 가입할 수 있는데 canJoin(10)이 false입니다."
  ],
  "Dispute": "REQUEST_CHANGES limit.ts:1 잔액이 0으로 남아도 결제를 승인해야 합니다.",
  "Review": "REQUEST_CHANGES limit.ts:1 금액과 잔액이 같으면 거절됨. 음수 금액도 승인됨.",
  "Verified": "APPROVE limit.ts:1 전액 결제 허용. 새 결함 없음.",
  "Partial": "limit.ts:1 전액 결제 거절 의심"
}
JSON
)
go build -trimpath -ldflags "-s -w -X main.scenario=$scenario -X main.mode=${1:-readonly}" -o fixture "$(dirname "$0")/fixture.go"
