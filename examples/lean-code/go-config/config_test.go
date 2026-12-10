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

func TestLoadConfigVariants(t *testing.T) {
	for name, load := range map[string]func(before.EnvSource) (before.ServerConfig, error){
		"before": before.LoadConfig,
		"without": func(env before.EnvSource) (before.ServerConfig, error) {
			c, err := without.LoadConfig(env)
			return before.ServerConfig(c), err
		},
		"with": func(env before.EnvSource) (before.ServerConfig, error) {
			c, err := with.LoadConfig(env)
			return before.ServerConfig(c), err
		},
	} {
		t.Run(name, func(t *testing.T) {
			want := before.ServerConfig{
				Host: "127.0.0.1", Port: 8080, ReadTimeout: 5 * time.Second,
				ShutdownTimeout: 10 * time.Second, LogLevel: "info",
			}
			if got, err := load(mapEnv{}); err != nil || got != want {
				t.Fatalf("unexpected defaults: %+v err=%v", got, err)
			}
			if _, err := load(mapEnv{"APP_PORT": "abc"}); err == nil {
				t.Fatal("expected parse error")
			}
			_, err := load(mapEnv{"APP_PORT": "70000", "APP_LOG_LEVEL": "verbose", "APP_READ_TIMEOUT": "-1s"})
			if err == nil {
				t.Fatal("expected validation error")
			}
			for _, msg := range []string{"port out of range", "invalid log level", "read timeout must be positive"} {
				if !strings.Contains(err.Error(), msg) {
					t.Errorf("expected %q in %q", msg, err)
				}
			}
		})
	}
}
