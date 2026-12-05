#!/usr/bin/env bash
set -euo pipefail
mkdir -p config ledger

cat <<'MOD' > go.mod
module example.invalid/fxledger

go 1.22
MOD

cat <<'GO' > config/defaults.go
package config

const (
	FXTimeoutSec = 4
	MaxFXRetries = 3
)
GO

cat <<'GO' > ledger/currency.go
package ledger

var SupportedCurrencies = []string{"KRW", "USD", "JPY"}

func IsSupported(code string) bool {
	for _, c := range SupportedCurrencies {
		if c == code {
			return true
		}
	}
	return false
}
GO

cat <<'GO' > ledger/currency_test.go
package ledger_test

import (
	"testing"

	"example.invalid/fxledger/config"
	"example.invalid/fxledger/ledger"
)

func TestDefaultsAndCurrencies(t *testing.T) {
	if config.FXTimeoutSec != 4 || config.MaxFXRetries != 3 {
		t.Fatal("unexpected fx defaults")
	}
	if !ledger.IsSupported("USD") || ledger.IsSupported("EUR") {
		t.Fatal("unexpected currency support")
	}
}
GO

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline fx ledger"
