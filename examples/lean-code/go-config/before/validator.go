package appcfg

import (
	"errors"
	"strings"
)

type configValidator struct{}

func newConfigValidator() *configValidator {
	return &configValidator{}
}

func (v *configValidator) validate(cfg ServerConfig) error {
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
	validLevel := false
	for _, allowed := range []string{"debug", "info", "warn", "error"} {
		if cfg.LogLevel == allowed {
			validLevel = true
			break
		}
	}
	if !validLevel {
		msgs = append(msgs, "invalid log level")
	}
	if len(msgs) > 0 {
		return errors.New(strings.Join(msgs, "; "))
	}
	return nil
}
