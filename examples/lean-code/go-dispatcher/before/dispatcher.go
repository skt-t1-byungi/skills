package dispatcher

import "errors"

type EventDispatcher struct {
	registry *SubscriptionRegistry
	matcher  TargetMatcher
	client   DeliveryClient
}

func NewEventDispatcher(subs []Subscription, client DeliveryClient) *EventDispatcher {
	return &EventDispatcher{
		registry: NewSubscriptionRegistry(subs),
		matcher:  NewPrefixTargetMatcher(),
		client:   client,
	}
}

func (d *EventDispatcher) Dispatch(event Event) ([]DeliveryResult, error) {
	if event.Topic == "" {
		return nil, errors.New("event topic must not be empty")
	}
	targets := d.registry.FindTargets(event.Topic, d.matcher)
	results := make([]DeliveryResult, 0, len(targets))
	var firstErr error
	for i := 0; i < len(targets); i++ {
		err := d.client.Send(targets[i], event.Payload)
		results = append(results, DeliveryResult{Target: targets[i], Err: err})
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return results, firstErr
}

func DispatchEvent(subs []Subscription, client DeliveryClient, event Event) ([]DeliveryResult, error) {
	d := NewEventDispatcher(subs, client)
	return d.Dispatch(event)
}
