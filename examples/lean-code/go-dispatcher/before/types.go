package dispatcher

type Event struct {
	Topic   string
	Payload string
}

type DeliveryResult struct {
	Target string
	Err    error
}

type TargetMatcher interface {
	Matches(topic string, pattern string) bool
}

type DeliveryClient interface {
	Send(target string, payload string) error
}
