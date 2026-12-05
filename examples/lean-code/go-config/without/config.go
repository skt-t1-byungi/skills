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

var validLogLevels = []string{"debug", "info", "warn", "error"}

func LoadConfig(src EnvSource) (ServerConfig, error) {
	port, err := envParse(src, "APP_PORT", 8080, strconv.Atoi)
	if err != nil {
		return ServerConfig{}, err
	}
	readTimeout, err := envParse(src, "APP_READ_TIMEOUT", 5*time.Second, time.ParseDuration)
	if err != nil {
		return ServerConfig{}, err
	}
	shutdownTimeout, err := envParse(src, "APP_SHUTDOWN_TIMEOUT", 10*time.Second, time.ParseDuration)
	if err != nil {
		return ServerConfig{}, err
	}

	cfg := ServerConfig{
		Host:            envString(src, "APP_HOST", "127.0.0.1"),
		Port:            port,
		ReadTimeout:     readTimeout,
		ShutdownTimeout: shutdownTimeout,
		LogLevel:        envString(src, "APP_LOG_LEVEL", "info"),
	}
	if err := validate(cfg); err != nil {
		return ServerConfig{}, err
	}
	return cfg, nil
}

// envString returns the value of key, or fallback if it is unset or empty.
func envString(src EnvSource, key, fallback string) string {
	if val, ok := src.Lookup(key); ok && val != "" {
		return val
	}
	return fallback
}

// envParse parses the value of key, or returns fallback if it is unset or empty.
func envParse[T any](src EnvSource, key string, fallback T, parse func(string) (T, error)) (T, error) {
	val, ok := src.Lookup(key)
	if !ok || val == "" {
		return fallback, nil
	}
	v, err := parse(val)
	if err != nil {
		var zero T
		return zero, fmt.Errorf("invalid %s: %w", key, err)
	}
	return v, nil
}

// validate reports all constraint violations in cfg as a single error.
func validate(cfg ServerConfig) error {
	var msgs []string
	if cfg.Port < 1 || cfg.Port > 65535 {
		msgs = append(msgs, "port out of range")
	}
	if cfg.ReadTimeout <= 0 {
		msgs = append(msgs, "read timeout must be positive")
	}
	if cfg.ShutdownTimeout <= 0 {
		msgs = append(msgs, "shutdown timeout must be positive")
	}
	if !slices.Contains(validLogLevels, cfg.LogLevel) {
		msgs = append(msgs, "invalid log level")
	}
	if len(msgs) > 0 {
		return errors.New(strings.Join(msgs, "; "))
	}
	return nil
}
