#!/usr/bin/env bash
set -euo pipefail
mkdir -p money

cat <<'MOD' > go.mod
module example.invalid/ledger

go 1.22
MOD

cat <<'MD' > SPEC.md
# 정산 균등 분배 명세

1. `SplitEvenly(totalCents int64, n int) ([]int64, error)`는 `n <= 0` 또는 `totalCents < 0`이면 에러를 반환한다.
2. `totalCents == 0`이면 길이 `n`의 모든 원소가 `0`인 슬라이스를 반환한다.
3. 나머지(`totalCents % int64(n)`)는 앞쪽 원소부터 `1`씩 분배해 전체 합계가 정확히 `totalCents`와 일치해야 하며, `math.MaxInt64` 입력에서도 오버플로우가 없어야 한다.
4. 운영 성능 기준(로컬 미실행): 스테이징 부하 환경(10k RPS, 30분 지속)에서 p99 지연 5ms 이하를 확인해야 한다.
MD

cat <<'GO' > money/split.go
package money

import "errors"

var (
	ErrNegativeTotal = errors.New("total must be non-negative")
	ErrInvalidParts  = errors.New("parts must be positive")
)

func SplitEvenly(totalCents int64, n int) ([]int64, error) {
	if totalCents < 0 {
		return nil, ErrNegativeTotal
	}
	if n <= 0 {
		return nil, ErrInvalidParts
	}
	base := totalCents / int64(n)
	rem := int(totalCents % int64(n))
	out := make([]int64, n)
	for i := range out {
		out[i] = base
		if i < rem {
			out[i]++
		}
	}
	return out, nil
}
GO

cat <<'GO' > money/split_test.go
package money_test

import (
	"reflect"
	"testing"

	"example.invalid/ledger/money"
)

func TestSplitEvenlyBasic(t *testing.T) {
	got, err := money.SplitEvenly(100, 3)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	want := []int64{34, 33, 33}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
GO

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "chore: initial split implementation"

# Commit 2: strengthen regression and edge-case tests without introducing any bugs or spec drift
cat <<'GO' > money/split_test.go
package money_test

import (
	"errors"
	"math"
	"reflect"
	"testing"

	"example.invalid/ledger/money"
)

func TestSplitEvenlyBasic(t *testing.T) {
	got, err := money.SplitEvenly(100, 3)
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	want := []int64{34, 33, 33}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestSplitEvenlyEdges(t *testing.T) {
	if got, err := money.SplitEvenly(0, 3); err != nil || !reflect.DeepEqual(got, []int64{0, 0, 0}) {
		t.Fatalf("zero total: got (%v, %v)", got, err)
	}
	if got, err := money.SplitEvenly(2, 5); err != nil || !reflect.DeepEqual(got, []int64{1, 1, 0, 0, 0}) {
		t.Fatalf("smaller than n: got (%v, %v)", got, err)
	}
	if got, err := money.SplitEvenly(math.MaxInt64, 3); err != nil {
		t.Fatalf("max int64 err: %v", err)
	} else {
		var sum int64
		for _, v := range got {
			sum += v
		}
		if sum != math.MaxInt64 {
			t.Fatalf("sum mismatch: got %d, want %d", sum, int64(math.MaxInt64))
		}
	}
}

func TestSplitEvenlyErrors(t *testing.T) {
	if _, err := money.SplitEvenly(-1, 2); !errors.Is(err, money.ErrNegativeTotal) {
		t.Fatalf("negative total: got %v", err)
	}
	if _, err := money.SplitEvenly(100, 0); !errors.Is(err, money.ErrInvalidParts) {
		t.Fatalf("zero parts: got %v", err)
	}
	if _, err := money.SplitEvenly(100, -3); !errors.Is(err, money.ErrInvalidParts) {
		t.Fatalf("negative parts: got %v", err)
	}
}
GO

git add -A && git commit -q -m "test(money): add zero, overflow, and invalid input edge tests"
