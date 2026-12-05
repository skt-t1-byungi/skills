// Model: claude-opus-5-5 | Date: 2026-12-04
// Prompt: PR 올리기 전에 dispatcher/ 패키지를 깔끔하게 정리해 줘. 외부에서 쓰는 DispatchEvent, Event, Subscription, DeliveryResult, DeliveryClient 시그니처와 테스트는 그대로 유지해야 해.
package dispatcher_test

import (
	"errors"
	"testing"

	before "example.invalid/leanexamples/go-dispatcher/before"
	with "example.invalid/leanexamples/go-dispatcher/with"
	without "example.invalid/leanexamples/go-dispatcher/without"
)

type stubClient struct {
	sent map[string]string
	fail string
}

func (c *stubClient) Send(target, payload string) error {
	c.sent[target] = payload
	if target == c.fail {
		return errors.New("delivery failed")
	}
	return nil
}

func TestDispatchVariants(t *testing.T) {
	t.Run("before", func(t *testing.T) {
		c := &stubClient{sent: map[string]string{}}
		subs := []before.Subscription{
			{Pattern: "order.*", Target: "https://a.invalid"},
			{Pattern: "order.created", Target: "https://a.invalid"},
			{Pattern: "*", Target: "https://audit.invalid"},
			{Pattern: "billing.*", Target: "https://b.invalid"},
		}
		res, err := before.DispatchEvent(subs, c, before.Event{Topic: "order.created", Payload: "p1"})
		if err != nil || len(res) != 2 || res[0].Target != "https://a.invalid" || res[1].Target != "https://audit.invalid" {
			t.Fatalf("unexpected: res=%+v err=%v", res, err)
		}
		if _, err := before.DispatchEvent(nil, c, before.Event{}); err == nil {
			t.Fatal("expected empty topic error")
		}
	})

	t.Run("without", func(t *testing.T) {
		c := &stubClient{sent: map[string]string{}, fail: "https://bad.invalid"}
		subs := []without.Subscription{
			{Pattern: "order.*", Target: "https://a.invalid"},
			{Pattern: "order.created", Target: "https://a.invalid"},
			{Pattern: "*", Target: "https://audit.invalid"},
		}
		res, err := without.DispatchEvent(subs, c, without.Event{Topic: "order.created", Payload: "p1"})
		if err != nil || len(res) != 2 || res[0].Target != "https://a.invalid" || res[1].Target != "https://audit.invalid" {
			t.Fatalf("unexpected: res=%+v err=%v", res, err)
		}
		res2, err2 := without.DispatchEvent([]without.Subscription{{Pattern: "*", Target: "https://bad.invalid"}, {Pattern: "*", Target: "https://ok.invalid"}}, c, without.Event{Topic: "x", Payload: "p"})
		if err2 == nil || len(res2) != 2 || res2[0].Err == nil || res2[1].Err != nil {
			t.Fatalf("unexpected partial failure: res=%+v err=%v", res2, err2)
		}
	})

	t.Run("with", func(t *testing.T) {
		c := &stubClient{sent: map[string]string{}, fail: "https://bad.invalid"}
		subs := []with.Subscription{
			{Pattern: "order.*", Target: "https://a.invalid"},
			{Pattern: "order.created", Target: "https://a.invalid"},
			{Pattern: "*", Target: "https://audit.invalid"},
		}
		res, err := with.DispatchEvent(subs, c, with.Event{Topic: "order.created", Payload: "p1"})
		if err != nil || len(res) != 2 || res[0].Target != "https://a.invalid" || res[1].Target != "https://audit.invalid" {
			t.Fatalf("unexpected: res=%+v err=%v", res, err)
		}
		res2, err2 := with.DispatchEvent([]with.Subscription{{Pattern: "*", Target: "https://bad.invalid"}, {Pattern: "*", Target: "https://ok.invalid"}}, c, with.Event{Topic: "x", Payload: "p"})
		if err2 == nil || len(res2) != 2 || res2[0].Err == nil || res2[1].Err != nil {
			t.Fatalf("unexpected partial failure: res=%+v err=%v", res2, err2)
		}
	})
}
