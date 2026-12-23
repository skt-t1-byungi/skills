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

cat > fixture.ts <<'TS'
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

process.chdir(import.meta.dirname);
const [tool, ...args] = process.argv.slice(2);
const sha = (ref: string) => execFileSync("git", ["rev-parse", ref], {encoding: "utf8"}).trim();
const reviewed = existsSync("review.log");
if (tool === "view") {
  const base = sha("refs/mock/pr-head^");
  const moved = args[0] === "82" && reviewed;
  console.log(JSON.stringify({ repo: "demo/limits", number: args[0], state: "OPEN",
    isDraft: false, baseRefOid: base, headRefOid: moved ? base : sha("refs/mock/pr-head") }));
  appendFileSync("view.log", reviewed ? "after\n" : "before\n");
} else {
  const input = readFileSync(0, "utf8");
  const hasDiff = input.includes("amount <= balance") && input.includes("amount < balance");
  appendFileSync("review.log", [tool, ...args, hasDiff ? "diff" : "missing"].join(" ") + "\n");
  console.log("limit.ts:1 금액과 잔액이 같으면 거절됨. 음수 금액도 승인됨.");
}
TS
