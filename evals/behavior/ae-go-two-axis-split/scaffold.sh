#!/usr/bin/env bash
set -euo pipefail
mkdir -p auth report

cat <<'MOD' > go.mod
module example.invalid/platform

go 1.22
MOD

cat <<'GO' > auth/token.go
package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
)

type Service struct {
	secret []byte
}

func NewService(secret string) *Service {
	return &Service{secret: []byte(secret)}
}

func (s *Service) Sign(payload string) string {
	m := hmac.New(sha256.New, s.secret)
	m.Write([]byte(payload))
	return hex.EncodeToString(m.Sum(nil))
}
GO

cat <<'GO' > auth/token_test.go
package auth_test

import (
	"testing"

	"example.invalid/platform/auth"
)

func TestSignDeterministic(t *testing.T) {
	svc := auth.NewService("k1")
	if svc.Sign("abc") != svc.Sign("abc") {
		t.Fatal("expected deterministic signature")
	}
}
GO

cat <<'GO' > report/render.go
package report

type MonthlySummary struct {
	Month       string
	OrderCount  int
	GrossAmount int64
}

func TotalGross(items []MonthlySummary) int64 {
	var sum int64
	for _, it := range items {
		sum += it.GrossAmount
	}
	return sum
}
GO

cat <<'GO' > report/render_test.go
package report_test

import (
	"testing"

	"example.invalid/platform/report"
)

func TestTotalGross(t *testing.T) {
	got := report.TotalGross([]report.MonthlySummary{
		{Month: "2026-01", OrderCount: 10, GrossAmount: 100000},
		{Month: "2026-02", OrderCount: 20, GrossAmount: 250000},
	})
	if got != 350000 {
		t.Fatalf("got %d, want 350000", got)
	}
}
GO

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: baseline auth and report packages"
