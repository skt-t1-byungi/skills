package dispatcher

type Subscription struct {
	Pattern string
	Target  string
}

type SubscriptionRegistry struct {
	items []Subscription
}

func NewSubscriptionRegistry(subs []Subscription) *SubscriptionRegistry {
	copied := make([]Subscription, len(subs))
	for i := 0; i < len(subs); i++ {
		copied[i] = subs[i]
	}
	return &SubscriptionRegistry{items: copied}
}

func (r *SubscriptionRegistry) FindTargets(topic string, matcher TargetMatcher) []string {
	targets := make([]string, 0)
	seen := make(map[string]bool)
	for i := 0; i < len(r.items); i++ {
		sub := r.items[i]
		if matcher.Matches(topic, sub.Pattern) {
			if !seen[sub.Target] {
				seen[sub.Target] = true
				targets = append(targets, sub.Target)
			}
		}
	}
	return targets
}
