package appcfg

import "time"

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
