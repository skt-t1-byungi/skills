package dispatcher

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
