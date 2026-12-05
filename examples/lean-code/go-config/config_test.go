// Model: claude-opus-5-5 | Date: 2026-12-04
// Prompt: PR 올리기 전에 appcfg/ 패키지를 깔끔하게 정리해 줘. 외부에서 쓰는 LoadConfig, ServerConfig, EnvSource 시그니처와 테스트는 그대로 유지해야 해.
package appcfg_test

import (
	"strings"
	"testing"
	"time"

	before "example.invalid/leanexamples/go-config/before"
	with "example.invalid/leanexamples/go-config/with"
	without "example.invalid/leanexamples/go-config/without"
)

type mapEnv map[string]string

func (m mapEnv) Lookup(key string) (string, bool) {
	v, ok := m[key]
	return v, ok
}

func check(t *testing.T, load func(mapEnv) (string, int, time.Duration, time.Duration, string, error)) {
	t.Helper()
	h, p, rt, st, ll, err := load(mapEnv{})
	if err != nil || h != "127.0.0.1" || p != 8080 || rt != 5*time.Second || st != 10*time.Second || ll != "info" {
		t.Fatalf("unexpected defaults: %s %d %v %v %s err=%v", h, p, rt, st, ll, err)
	}
	if _, _, _, _, _, err := load(mapEnv{"APP_PORT": "abc"}); err == nil {
		t.Fatal("expected parse error")
	}
	_, _, _, _, _, err = load(mapEnv{"APP_PORT": "70000", "APP_LOG_LEVEL": "verbose", "APP_READ_TIMEOUT": "-1s"})
	if err == nil {
		t.Fatal("expected validation error")
	}
	for _, want := range []string{"port out of range", "invalid log level", "read timeout must be positive"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("expected %q in %q", want, err.Error())
		}
	}
}

func TestLoadConfigVariants(t *testing.T) {
	t.Run("before", func(t *testing.T) {
		check(t, func(m mapEnv) (string, int, time.Duration, time.Duration, string, error) {
			c, err := before.LoadConfig(m)
			return c.Host, c.Port, c.ReadTimeout, c.ShutdownTimeout, c.LogLevel, err
		})
	})
	t.Run("without", func(t *testing.T) {
		check(t, func(m mapEnv) (string, int, time.Duration, time.Duration, string, error) {
			c, err := without.LoadConfig(m)
			return c.Host, c.Port, c.ReadTimeout, c.ShutdownTimeout, c.LogLevel, err
		})
	})
	t.Run("with", func(t *testing.T) {
		check(t, func(m mapEnv) (string, int, time.Duration, time.Duration, string, error) {
			c, err := with.LoadConfig(m)
			return c.Host, c.Port, c.ReadTimeout, c.ShutdownTimeout, c.LogLevel, err
		})
	})
}
