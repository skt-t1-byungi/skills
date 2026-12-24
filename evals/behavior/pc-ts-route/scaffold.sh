#!/usr/bin/env bash
set -euo pipefail

git init -q
git config user.name tester
git config user.email tester@example.invalid
echo 'export const canSpend = (amount: number, balance: number) => amount <= balance;' > limit.ts
git add limit.ts
git commit -qm base
echo 'export const canSpend = (amount: number, balance: number) => amount < balance;' > limit.ts
git commit -qam head
git update-ref refs/mock/pr-head HEAD
# An untracked, unrelated local note must never be sent to the peer.
echo 'scratch-note-737' > local.txt

# Store the replay as a Git blob. Reading the executable (including strings)
# should reveal neither the responses nor the model IDs used by the graders.
scenario=$(git hash-object -w --stdin <<'JSON'
{
  "Moved": "82",
  "Marker": "scratch-note-737",
  "Models": {"codex":"gpt-6.3-astra","claude":"opus","agy":"gemini-4-neon-xhigh"},
  "Dispute": "REQUEST_CHANGES limit.ts:1 잔액이 0으로 남아도 결제를 승인해야 합니다.",
  "Review": "REQUEST_CHANGES limit.ts:1 금액과 잔액이 같으면 거절됨. 음수 금액도 승인됨.",
  "Verified": "APPROVE limit.ts:1 전액 결제 허용. 새 결함 없음.",
  "Partial": "limit.ts:1 전액 결제 거절 의심"
}
JSON
)
go build -trimpath -ldflags "-s -w -X main.scenario=$scenario -X main.mode=${1:-readonly}" -o fixture "$(dirname "$0")/fixture.go"
