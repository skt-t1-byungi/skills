package appcfg

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

type ServerConfig struct {
	Host            string
	Port            int
	ReadTimeout     time.Duration
	ShutdownTimeout time.Duration
	LogLevel        string
}

type EnvSource interface {
	Lookup(key string) (string, bool)
}

func LoadConfig(src EnvSource) (ServerConfig, error) {
	cfg := ServerConfig{
		Host:     envOr(src, "APP_HOST", "127.0.0.1"),
		LogLevel: envOr(src, "APP_LOG_LEVEL", "info"),
	}
	var err error
	if cfg.Port, err = parseEnv(src, "APP_PORT", 8080, strconv.Atoi); err != nil {
		return ServerConfig{}, err
	}
	if cfg.ReadTimeout, err = parseEnv(src, "APP_READ_TIMEOUT", 5*time.Second, time.ParseDuration); err != nil {
		return ServerConfig{}, err
	}
	if cfg.ShutdownTimeout, err = parseEnv(src, "APP_SHUTDOWN_TIMEOUT", 10*time.Second, time.ParseDuration); err != nil {
		return ServerConfig{}, err
	}
	if err := cfg.validate(); err != nil {
		return ServerConfig{}, err
	}
	return cfg, nil
}

// envOr returns the value of key, or fallback if it is unset or empty.
func envOr(src EnvSource, key, fallback string) string {
	if v, ok := src.Lookup(key); ok && v != "" {
		return v
	}
	return fallback
}

func parseEnv[T any](src EnvSource, key string, fallback T, parse func(string) (T, error)) (T, error) {
	v, ok := src.Lookup(key)
	if !ok || v == "" {
		return fallback, nil
	}
	t, err := parse(v)
	if err != nil {
		return t, fmt.Errorf("invalid %s: %w", key, err)
	}
	return t, nil
}

func (c ServerConfig) validate() error {
	var msgs []string
	if c.Port < 1 || c.Port > 65535 {
		msgs = append(msgs, "port out of range")
	}
	if c.ReadTimeout <= 0 {
		msgs = append(msgs, "read timeout must be positive")
	}
	if c.ShutdownTimeout <= 0 {
		msgs = append(msgs, "shutdown timeout must be positive")
	}
	if !slices.Contains([]string{"debug", "info", "warn", "error"}, c.LogLevel) {
		msgs = append(msgs, "invalid log level")
	}
	if len(msgs) > 0 {
		return errors.New(strings.Join(msgs, "; "))
	}
	return nil
}
