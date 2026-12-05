#!/usr/bin/env bash
set -euo pipefail
mkdir -p gateway

cat <<'MOD' > go.mod
module example.invalid/apigateway

go 1.22
MOD

cat <<'GO' > gateway/config.go
package gateway

const (
	BurstLimit = 100
	WindowSec  = 1
)
GO

cat <<'GO' > gateway/config_test.go
package gateway_test

import (
	"testing"

	"example.invalid/apigateway/gateway"
)

func TestConfigDefaults(t *testing.T) {
	if gateway.BurstLimit != 100 || gateway.WindowSec != 1 {
		t.Fatal("unexpected gateway limits")
	}
}
GO

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline gateway config"
