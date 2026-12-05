package dispatcher

import (
	"errors"
	"strings"
)

type Event struct {
	Topic   string
	Payload string
}

type Subscription struct {
	Pattern string
	Target  string
}

type DeliveryResult struct {
	Target string
	Err    error
}

type DeliveryClient interface {
	Send(target string, payload string) error
}

// DispatchEvent sends the event payload once to every distinct target whose
// subscription pattern matches the topic, in subscription order. It returns a
// result per target and the first delivery error, if any.
func DispatchEvent(subs []Subscription, client DeliveryClient, event Event) ([]DeliveryResult, error) {
	if event.Topic == "" {
		return nil, errors.New("event topic must not be empty")
	}
	results := []DeliveryResult{}
	var firstErr error
	seen := make(map[string]bool)
	for _, sub := range subs {
		if seen[sub.Target] || !matches(event.Topic, sub.Pattern) {
			continue
		}
		seen[sub.Target] = true
		err := client.Send(sub.Target, event.Payload)
		results = append(results, DeliveryResult{Target: sub.Target, Err: err})
		if firstErr == nil {
			firstErr = err
		}
	}
	return results, firstErr
}

// matches supports "*", "prefix.*" (any topic under prefix.), and exact topics.
func matches(topic, pattern string) bool {
	if pattern == "*" {
		return true
	}
	if strings.HasSuffix(pattern, ".*") {
		return strings.HasPrefix(topic, strings.TrimSuffix(pattern, "*"))
	}
	return topic == pattern
}
