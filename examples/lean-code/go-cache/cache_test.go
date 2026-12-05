// Model: claude-opus-5-5 | Date: 2026-12-05
// Prompt: PR 올리기 전에 ttlcache/ 패키지를 깔끔하게 정리해 줘. 외부에서 쓰는 New, Cache, Clock 시그니처와 테스트는 그대로 유지돼야 해.
// Outcome:
//   before:  4파일 114L (Clock · SystemClock · cacheEntry · EvictionPolicy · TTLEvictor · Cache)
//   without: 3파일 101L (evictor.go만 제거, clock.go · entry.go 분리 유지)
//   with:    1파일  86L (4→1파일 통합, systemClock 비공개화, Go 1.21+ maps.DeleteFunc 활용)
package ttlcache_test

import (
	"testing"
	"time"

	before "example.invalid/leanexamples/go-cache/before"
	with "example.invalid/leanexamples/go-cache/with"
	without "example.invalid/leanexamples/go-cache/without"
)

type fakeClock struct{ now time.Time }

func (f *fakeClock) Now() time.Time { return f.now }

func checkCache(t *testing.T, run func(clk *fakeClock) (v int, ok bool, expired bool, sweep1, length, sweep2 int)) {
	t.Helper()
	clk := &fakeClock{now: time.Date(2026, 3, 1, 10, 0, 0, 0, time.UTC)}
	v, ok, expired, s1, l, s2 := run(clk)
	if !ok || v != 1 || expired || s1 != 0 || l != 1 || s2 != 1 {
		t.Fatalf("unexpected: v=%d ok=%v expired=%v s1=%d l=%d s2=%d", v, ok, expired, s1, l, s2)
	}
}

func TestCacheVariants(t *testing.T) {
	t.Run("before", func(t *testing.T) {
		checkCache(t, func(clk *fakeClock) (int, bool, bool, int, int, int) {
			c := before.New[string, int](5*time.Second, clk)
			c.Set("a", 1)
			v, ok := c.Get("a")
			clk.now = clk.now.Add(4 * time.Second)
			c.Set("b", 2)
			clk.now = clk.now.Add(2 * time.Second)
			_, exp := c.Get("a")
			s1, l := c.Sweep(), c.Len()
			clk.now = clk.now.Add(4 * time.Second)
			return v, ok, exp, s1, l, c.Sweep()
		})
	})
	t.Run("without", func(t *testing.T) {
		checkCache(t, func(clk *fakeClock) (int, bool, bool, int, int, int) {
			c := without.New[string, int](5*time.Second, clk)
			c.Set("a", 1)
			v, ok := c.Get("a")
			clk.now = clk.now.Add(4 * time.Second)
			c.Set("b", 2)
			clk.now = clk.now.Add(2 * time.Second)
			_, exp := c.Get("a")
			s1, l := c.Sweep(), c.Len()
			clk.now = clk.now.Add(4 * time.Second)
			return v, ok, exp, s1, l, c.Sweep()
		})
	})
	t.Run("with", func(t *testing.T) {
		checkCache(t, func(clk *fakeClock) (int, bool, bool, int, int, int) {
			c := with.New[string, int](5*time.Second, clk)
			c.Set("a", 1)
			v, ok := c.Get("a")
			clk.now = clk.now.Add(4 * time.Second)
			c.Set("b", 2)
			clk.now = clk.now.Add(2 * time.Second)
			_, exp := c.Get("a")
			s1, l := c.Sweep(), c.Len()
			clk.now = clk.now.Add(4 * time.Second)
			return v, ok, exp, s1, l, c.Sweep()
		})
	})
}
