package ttlcache

import (
	"maps"
	"sync"
	"time"
)

type Clock interface {
	Now() time.Time
}

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now() }

type entry[V any] struct {
	value     V
	expiresAt time.Time // zero means no expiry
}

func (e entry[V]) expired(now time.Time) bool {
	return !e.expiresAt.IsZero() && !now.Before(e.expiresAt)
}

type Cache[K comparable, V any] struct {
	mu      sync.Mutex
	entries map[K]entry[V]
	ttl     time.Duration
	clock   Clock
}

// New creates a cache whose entries expire after ttl; ttl <= 0 disables expiry.
// A nil clock uses the system clock.
func New[K comparable, V any](ttl time.Duration, clock Clock) *Cache[K, V] {
	if clock == nil {
		clock = systemClock{}
	}
	return &Cache[K, V]{entries: make(map[K]entry[V]), ttl: ttl, clock: clock}
}

func (c *Cache[K, V]) Set(key K, value V) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var exp time.Time
	if c.ttl > 0 {
		exp = c.clock.Now().Add(c.ttl)
	}
	c.entries[key] = entry[V]{value, exp}
}

func (c *Cache[K, V]) Get(key K) (V, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if ok && e.expired(c.clock.Now()) {
		delete(c.entries, key)
		ok = false
	}
	if !ok {
		var zero V
		return zero, false
	}
	return e.value, true
}

// Sweep removes expired entries and returns how many were removed.
func (c *Cache[K, V]) Sweep() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.sweep()
}

// Len returns the number of unexpired entries.
func (c *Cache[K, V]) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sweep()
	return len(c.entries)
}

func (c *Cache[K, V]) sweep() int {
	before, now := len(c.entries), c.clock.Now()
	maps.DeleteFunc(c.entries, func(_ K, e entry[V]) bool { return e.expired(now) })
	return before - len(c.entries)
}
