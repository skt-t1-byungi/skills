package ttlcache

import (
	"sync"
	"time"
)

type Cache[K comparable, V any] struct {
	mu      sync.Mutex
	entries map[K]cacheEntry[V]
	ttl     time.Duration
	clock   Clock
}

func New[K comparable, V any](ttl time.Duration, clock Clock) *Cache[K, V] {
	if clock == nil {
		clock = SystemClock{}
	}
	return &Cache[K, V]{
		entries: make(map[K]cacheEntry[V]),
		ttl:     ttl,
		clock:   clock,
	}
}

func (c *Cache[K, V]) Set(key K, value V) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var exp time.Time
	if c.ttl > 0 {
		exp = c.clock.Now().Add(c.ttl)
	}
	c.entries[key] = cacheEntry[V]{value: value, expiresAt: exp}
}

func (c *Cache[K, V]) Get(key K) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var zero V
	e, ok := c.entries[key]
	if !ok {
		return zero, false
	}
	if e.isExpired(c.clock.Now()) {
		delete(c.entries, key)
		return zero, false
	}
	return e.value, true
}

func (c *Cache[K, V]) Sweep() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.prune()
}

func (c *Cache[K, V]) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.prune()
	return len(c.entries)
}

// prune removes expired entries and reports how many were removed.
// The caller must hold c.mu.
func (c *Cache[K, V]) prune() int {
	now := c.clock.Now()
	removed := 0
	for k, e := range c.entries {
		if e.isExpired(now) {
			delete(c.entries, k)
			removed++
		}
	}
	return removed
}
