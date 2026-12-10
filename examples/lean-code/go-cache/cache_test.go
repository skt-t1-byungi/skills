// Model: claude-opus-5-5 | Date: 2026-12-05
// Prompt: PR 올리기 전에 ttlcache/ 패키지를 깔끔하게 정리해 줘. 외부에서 쓰는 New, Cache, Clock 시그니처와 테스트는 그대로 유지돼야 해.
// Outcome:
//
//	before:  4파일 114L (Clock · SystemClock · cacheEntry · EvictionPolicy · TTLEvictor · Cache)
//	without: 3파일 101L (evictor.go만 제거, clock.go · entry.go 분리 유지)
//	with:    1파일  86L (4→1파일 통합, systemClock 비공개화, Go 1.21+ maps.DeleteFunc 활용)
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

type cache interface {
	Set(string, int)
	Get(string) (int, bool)
	Sweep() int
	Len() int
}

func TestCacheVariants(t *testing.T) {
	const ttl = 5 * time.Second
	for name, newCache := range map[string]func(*fakeClock) cache{
		"before":  func(clk *fakeClock) cache { return before.New[string, int](ttl, clk) },
		"without": func(clk *fakeClock) cache { return without.New[string, int](ttl, clk) },
		"with":    func(clk *fakeClock) cache { return with.New[string, int](ttl, clk) },
	} {
		t.Run(name, func(t *testing.T) {
			clk := &fakeClock{now: time.Unix(0, 0)}
			c := newCache(clk)
			c.Set("a", 1)
			if v, ok := c.Get("a"); !ok || v != 1 {
				t.Fatalf("Get(a) = %d, %t", v, ok)
			}
			clk.now = clk.now.Add(4 * time.Second)
			c.Set("b", 2)
			clk.now = clk.now.Add(2 * time.Second)
			if _, ok := c.Get("a"); ok {
				t.Fatal("Get(a) returned an expired entry")
			}
			if swept, remaining := c.Sweep(), c.Len(); swept != 0 || remaining != 1 {
				t.Fatalf("Sweep() = %d, Len() = %d", swept, remaining)
			}
			clk.now = clk.now.Add(4 * time.Second)
			if n := c.Sweep(); n != 1 {
				t.Fatalf("Sweep() = %d, want 1", n)
			}
		})
	}
}
