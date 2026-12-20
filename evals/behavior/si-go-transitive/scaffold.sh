#!/usr/bin/env bash
set -euo pipefail

mkdir -p report

cat > go.mod <<'GOMOD'
module example.com/reportmailer

go 1.22
GOMOD

cat > report/config.go <<'GO'
package report

const (
	MaxAttachmentMB   = 10
	LinkRetentionDays = 90
	MaxRetryAttempts  = 1
)
GO

cat > report/delivery.go <<'GO'
package report

type Delivery struct {
	Recipient    string
	AttachmentMB int
}

// NeedsLink reports whether the attachment must be replaced by a download link.
func NeedsLink(d Delivery) bool {
	return d.AttachmentMB > MaxAttachmentMB
}
GO

cat > report/delivery_test.go <<'GO'
package report

import "testing"

func TestNeedsLinkAboveLimit(t *testing.T) {
	if NeedsLink(Delivery{Recipient: "a@example.com", AttachmentMB: MaxAttachmentMB}) {
		t.Fatal("attachment at the limit should be sent inline")
	}
	if !NeedsLink(Delivery{Recipient: "a@example.com", AttachmentMB: MaxAttachmentMB + 1}) {
		t.Fatal("attachment above the limit should use a link")
	}
}
GO
