package appcfg

import (
	"strconv"
	"time"
)

type envReader struct {
	src EnvSource
}

func newEnvReader(src EnvSource) *envReader {
	return &envReader{src: src}
}

func (r *envReader) getString(key string, fallback string) string {
	val, ok := r.src.Lookup(key)
	if !ok || val == "" {
		return fallback
	}
	return val
}

func (r *envReader) getInt(key string, fallback int) (int, error) {
	val, ok := r.src.Lookup(key)
	if !ok || val == "" {
		return fallback, nil
	}
	n, err := strconv.Atoi(val)
	if err != nil {
		return 0, err
	}
	return n, nil
}

func (r *envReader) getDuration(key string, fallback time.Duration) (time.Duration, error) {
	val, ok := r.src.Lookup(key)
	if !ok || val == "" {
		return fallback, nil
	}
	d, err := time.ParseDuration(val)
	if err != nil {
		return 0, err
	}
	return d, nil
}
