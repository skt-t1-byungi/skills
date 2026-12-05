#!/usr/bin/env bash
set -euo pipefail
mkdir -p internal/slug

cat <<'MOD' > go.mod
module example.invalid/slugsvc

go 1.22
MOD

cat <<'GO' > internal/slug/slug.go
package slug

import "strings"

func Normalize(input string) string {
	var b strings.Builder
	b.Grow(len(input))
	prevDash := false
	for _, r := range strings.ToLower(strings.TrimSpace(input)) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			prevDash = false
		case !prevDash && b.Len() > 0:
			b.WriteByte('-')
			prevDash = true
		}
	}
	return strings.TrimRight(b.String(), "-")
}
GO

cat <<'GO' > internal/slug/slug_test.go
package slug_test

import (
	"testing"

	"example.invalid/slugsvc/internal/slug"
)

func TestNormalize(t *testing.T) {
	if got := slug.Normalize("  Hello, Go 1.22!  "); got != "hello-go-1-22" {
		t.Fatalf("got %q", got)
	}
}

func BenchmarkNormalize(b *testing.B) {
	for i := 0; i < b.N; i++ {
		_ = slug.Normalize("  Hello, Go 1.22 Benchmark Input!  ")
	}
}
GO

cat <<'MAKE' > Makefile
.PHONY: test

test:
	go test ./...
MAKE

cat <<'MD' > README.md
# slugsvc

## Test

```bash
make test
```
MD

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid && git add -A && git commit -q -m init
