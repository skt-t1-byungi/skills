#!/usr/bin/env bash
set -euo pipefail

mkdir -p audit

cat > go.mod <<'EOF'
module example.com/auditstore

go 1.22
EOF

cat > audit/config.go <<'EOF'
package audit

const (
	DefaultLocalKeepDays = 30
	MaxLocalDiskMB       = 2048
	ChainHashAlgorithm   = "sha256"
)
EOF

cat > audit/store.go <<'EOF'
package audit

import (
	"crypto/sha256"
	"encoding/hex"
	"time"
)

type Entry struct {
	ID        string
	ActorIP   string
	Action    string
	CreatedAt time.Time
	PrevHash  string
	Hash      string
}

func ComputeEntryHash(prevHash, id, actorIP, action string) string {
	sum := sha256.Sum256([]byte(prevHash + "|" + id + "|" + actorIP + "|" + action))
	return hex.EncodeToString(sum[:])
}
EOF

cat > audit/store_test.go <<'EOF'
package audit

import "testing"

func TestComputeEntryHashDeterministic(t *testing.T) {
	h1 := ComputeEntryHash("genesis", "1", "192.0.2.10", "LOGIN")
	h2 := ComputeEntryHash("genesis", "1", "192.0.2.10", "LOGIN")
	if h1 == "" || h1 != h2 {
		t.Fatalf("expected deterministic sha256 hash, got %q vs %q", h1, h2)
	}
}
EOF
