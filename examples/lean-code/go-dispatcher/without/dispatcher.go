package dispatcher

import (
	"errors"
	"strings"
)

// DispatchEvent sends the event payload once to each distinct target whose
// subscription pattern matches the event topic, in subscription order. Every
// target is attempted; the first delivery error, if any, is returned.
func DispatchEvent(subs []Subscription, client DeliveryClient, event Event) ([]DeliveryResult, error) {
	if event.Topic == "" {
		return nil, errors.New("event topic must not be empty")
	}
	results := make([]DeliveryResult, 0)
	var firstErr error
	for _, target := range matchingTargets(subs, event.Topic) {
		err := client.Send(target, event.Payload)
		results = append(results, DeliveryResult{Target: target, Err: err})
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return results, firstErr
}

// matchingTargets returns the deduplicated targets of subs matching topic.
func matchingTargets(subs []Subscription, topic string) []string {
	var targets []string
	seen := make(map[string]bool)
	for _, sub := range subs {
		if matches(topic, sub.Pattern) && !seen[sub.Target] {
			seen[sub.Target] = true
			targets = append(targets, sub.Target)
		}
	}
	return targets
}

// matches reports whether topic matches pattern: "*" matches everything,
// "a.*" matches any topic under "a.", and anything else must match exactly.
func matches(topic, pattern string) bool {
	if pattern == "*" {
		return true
	}
	if prefix, ok := strings.CutSuffix(pattern, ".*"); ok {
		return strings.HasPrefix(topic, prefix+".")
	}
	return topic == pattern
}
