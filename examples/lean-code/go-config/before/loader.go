package appcfg

import (
	"fmt"
	"time"
)

type ConfigLoader struct {
	reader    *envReader
	validator *configValidator
}

func NewConfigLoader(src EnvSource) *ConfigLoader {
	return &ConfigLoader{
		reader:    newEnvReader(src),
		validator: newConfigValidator(),
	}
}

func (l *ConfigLoader) Load() (ServerConfig, error) {
	host := l.reader.getString("APP_HOST", "127.0.0.1")
	port, err := l.reader.getInt("APP_PORT", 8080)
	if err != nil {
		return ServerConfig{}, fmt.Errorf("invalid APP_PORT: %w", err)
	}
	readTimeout, err := l.reader.getDuration("APP_READ_TIMEOUT", 5*time.Second)
	if err != nil {
		return ServerConfig{}, fmt.Errorf("invalid APP_READ_TIMEOUT: %w", err)
	}
	shutdownTimeout, err := l.reader.getDuration("APP_SHUTDOWN_TIMEOUT", 10*time.Second)
	if err != nil {
		return ServerConfig{}, fmt.Errorf("invalid APP_SHUTDOWN_TIMEOUT: %w", err)
	}
	logLevel := l.reader.getString("APP_LOG_LEVEL", "info")

	cfg := ServerConfig{
		Host:            host,
		Port:            port,
		ReadTimeout:     readTimeout,
		ShutdownTimeout: shutdownTimeout,
		LogLevel:        logLevel,
	}
	if err := l.validator.validate(cfg); err != nil {
		return ServerConfig{}, err
	}
	return cfg, nil
}

func LoadConfig(src EnvSource) (ServerConfig, error) {
	return NewConfigLoader(src).Load()
}
