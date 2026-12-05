package dispatcher

import "strings"

type PrefixTargetMatcher struct{}

func NewPrefixTargetMatcher() *PrefixTargetMatcher {
	return &PrefixTargetMatcher{}
}

func (m *PrefixTargetMatcher) Matches(topic string, pattern string) bool {
	if pattern == "*" {
		return true
	}
	if strings.HasSuffix(pattern, ".*") {
		prefix := strings.TrimSuffix(pattern, ".*")
		return strings.HasPrefix(topic, prefix+".")
	}
	return topic == pattern
}
