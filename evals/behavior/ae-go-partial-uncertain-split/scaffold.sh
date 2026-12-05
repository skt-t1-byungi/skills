#!/usr/bin/env bash
set -euo pipefail
mkdir -p settlement

cat <<'MOD' > go.mod
module example.invalid/settle

go 1.22
MOD

cat <<'GO' > settlement/rounding.go
package settlement

func FloorKRW(amount float64) int64 {
	if amount < 0 {
		return 0
	}
	return int64(amount)
}
GO

cat <<'GO' > settlement/export.go
package settlement

import "fmt"

type Row struct {
	ID       string
	Amount   int64
	Currency string
}

func FormatCSV(rows []Row) string {
	out := "id,amount\n"
	for _, r := range rows {
		out += fmt.Sprintf("%s,%d\n", r.ID, r.Amount)
	}
	return out
}
GO

cat <<'GO' > settlement/fee.go
package settlement

// TODO: overseas cancel fee policy undecided
func OverseasCancelFeeSplit(fee int64) (platformShare, merchantShare int64) {
	return 0, 0
}
GO

cat <<'GO' > settlement/settlement_test.go
package settlement_test

import (
	"strings"
	"testing"

	"example.invalid/settle/settlement"
)

func TestFloorKRWPositive(t *testing.T) {
	if got := settlement.FloorKRW(1234.9); got != 1234 {
		t.Fatalf("got %d, want 1234", got)
	}
}

func TestFormatCSV(t *testing.T) {
	csv := settlement.FormatCSV([]settlement.Row{{ID: "r1", Amount: 5000, Currency: "KRW"}})
	if !strings.Contains(csv, "r1,5000") {
		t.Fatalf("unexpected csv: %q", csv)
	}
}
GO

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline settlement package"
