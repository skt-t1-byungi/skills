package ttlcache

import "time"

type EvictionPolicy[K comparable, V any] interface {
	Prune(entries map[K]cacheEntry[V], now time.Time) int
}

type TTLEvictor[K comparable, V any] struct{}

func (TTLEvictor[K, V]) Prune(entries map[K]cacheEntry[V], now time.Time) int {
	removed := 0
	for k, e := range entries {
		if e.isExpired(now) {
			delete(entries, k)
			removed++
		}
	}
	return removed
}
