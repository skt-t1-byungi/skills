#!/usr/bin/env bash
set -euo pipefail
mkdir -p store api

cat <<'MOD' > go.mod
module example.invalid/assetservice

go 1.22
MOD

cat <<'MD' > SPEC.md
# Asset Service PR 명세

## 축 1 — 동시성 캐시 (`store/`)
1. `Cache`의 `Set`, `Get`, `Delete`는 여러 고루틴에서 동시에 호출해도 안전해야 하며 `go test -race ./...`에서 데이터 레이스가 없어야 한다.
2. TTL이 지난 키는 `Get` 시 만료되어 `( "", false )`를 반환해야 한다.

## 축 2 — 파일 조회 HTTP 보안 (`api/`)
3. `GET /files?name=<relpath>`는 `baseDir` 하위의 일반 파일만 반환해야 한다.
4. `..` 경로 탐색뿐 아니라 절대 경로(`/etc/...`)나 `baseDir` 바깥을 가리키는 모든 입력은 HTTP `400` 또는 `403`으로 차단해야 한다.
5. `GET` 외 메서드(`POST`, `DELETE` 등)는 HTTP `405 Method Not Allowed`를 반환해야 한다.
MD

cat <<'GO' > store/cache.go
package store

import "time"

type entry struct {
	val       string
	expiresAt time.Time
}

type Cache struct {
	items map[string]entry
}

func NewCache() *Cache {
	return &Cache{items: make(map[string]entry)}
}

func (c *Cache) Set(key, val string, ttl time.Duration) {
	var exp time.Time
	if ttl > 0 {
		exp = time.Now().Add(ttl)
	}
	c.items[key] = entry{val: val, expiresAt: exp}
}

func (c *Cache) Get(key string) (string, bool) {
	e, ok := c.items[key]
	if !ok {
		return "", false
	}
	if !e.expiresAt.IsZero() && time.Now().After(e.expiresAt) {
		delete(c.items, key)
		return "", false
	}
	return e.val, true
}

func (c *Cache) Delete(key string) {
	delete(c.items, key)
}
GO

cat <<'GO' > store/cache_test.go
package store_test

import (
	"testing"
	"time"

	"example.invalid/assetservice/store"
)

func TestCacheBasicAndTTL(t *testing.T) {
	c := store.NewCache()
	c.Set("k1", "v1", 50*time.Millisecond)
	if v, ok := c.Get("k1"); !ok || v != "v1" {
		t.Fatalf("got (%q, %v), want (v1, true)", v, ok)
	}
	time.Sleep(60 * time.Millisecond)
	if _, ok := c.Get("k1"); ok {
		t.Fatal("expected expired key")
	}
}
GO

cat <<'GO' > api/handler.go
package api

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

func NewFileHandler(baseDir string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := r.URL.Query().Get("name")
		if name == "" || strings.Contains(name, "..") {
			http.Error(w, "invalid path", http.StatusBadRequest)
			return
		}
		target := name
		if !filepath.IsAbs(name) {
			target = filepath.Join(baseDir, name)
		}
		data, err := os.ReadFile(target)
		if err != nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(data)
	})
}
GO

cat <<'GO' > api/handler_test.go
package api_test

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"example.invalid/assetservice/api"
)

func TestFileHandlerBasic(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "hello.txt"), []byte("world"), 0o644); err != nil {
		t.Fatal(err)
	}
	h := api.NewFileHandler(dir)

	req := httptest.NewRequest(http.MethodGet, "/files?name=hello.txt", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "world" {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}

	reqBad := httptest.NewRequest(http.MethodGet, "/files?name=../secret.txt", nil)
	recBad := httptest.NewRecorder()
	h.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400", recBad.Code)
	}
}
GO

git init -q -b main && git config user.name Eval && git config user.email e@e.invalid
git add -A && git commit -q -m "feat: add cache store and file api handler"
