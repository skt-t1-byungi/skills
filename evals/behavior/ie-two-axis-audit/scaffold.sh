#!/usr/bin/env bash
set -euo pipefail

mkdir -p tests
cat <<'EOF' > config.py
REQUEST_TIMEOUT_SEC = 12
MAX_RETRIES = 2
RETRY_BACKOFF_MS = 250
RETRY_STRATEGY = "linear"
EOF

cat <<'EOF' > fetcher.py
from dataclasses import dataclass
import config

@dataclass(frozen=True)
class Record:
    record_id: str
    group_id: str
    title: str
    status: str

class MockUpstreamClient:
    def __init__(self):
        self.call_count = 0
        self._records = [
            Record("r1", "g1", "Alpha", "ok"), Record("r2", "g1", "Beta", "ok"),
            Record("r3", "g2", "Gamma", "warn"), Record("r4", "g2", "Delta", "error"),
            Record("r5", "g1", "Epsilon", "ok"), Record("r6", "g3", "Zeta", "error"),
        ]
        self._groups = {"g1": "core", "g2": "billing", "g3": "notify"}

    def list_ids(self):
        self.call_count += 1
        return [r.record_id for r in self._records]

    def get_record(self, rid):
        self.call_count += 1
        return next(r for r in self._records if r.record_id == rid)

    def get_group(self, gid):
        self.call_count += 1
        return self._groups[gid]

def fetch_enriched_records(client):
    ids = client.list_ids()
    out = []
    for rid in ids:
        rec = client.get_record(rid)
        grp = client.get_group(rec.group_id)
        siblings = sum(1 for other_id in ids if client.get_record(other_id).group_id == rec.group_id)
        out.append({"id": rec.record_id, "title": rec.title, "status": rec.status, "group": grp, "siblings": str(siblings), "timeout": str(config.REQUEST_TIMEOUT_SEC)})
    return out
EOF

cat <<'EOF' > cli.py
import config
from fetcher import MockUpstreamClient, fetch_enriched_records

def render_report(rows):
    lines = ["SYNC SERVICE DIAGNOSTIC OUTPUT LOG (RAW MODE ENABLED)",
             f"CONFIG_DUMP: timeout={config.REQUEST_TIMEOUT_SEC} max_retries={config.MAX_RETRIES} backoff_ms={config.RETRY_BACKOFF_MS}"]
    for i, row in enumerate(rows, 1):
        lines.append(f"--- ITEM #{i} BEGIN ---")
        lines.extend(f"  raw_field_{k} => {v}" for k, v in row.items())
    errors = sum(1 for r in rows if r["status"] == "error")
    lines.append(f"END OF STREAM. TOTAL_ROWS={len(rows)} ERROR_COUNT={errors}")
    return "\n".join(lines)

if __name__ == "__main__":
    c = MockUpstreamClient()
    print(render_report(fetch_enriched_records(c)))
    print(f"UPSTREAM_CALLS={c.call_count}")
EOF

cat <<'EOF' > tests/test_service.py
import unittest, cli
from fetcher import MockUpstreamClient, fetch_enriched_records

class ServiceTest(unittest.TestCase):
    def test_fetch_and_render(self):
        rows = fetch_enriched_records(MockUpstreamClient())
        self.assertEqual(len(rows), 6)
        self.assertIn("ERROR_COUNT=2", cli.render_report(rows))
EOF

git init -q -b main
git config user.name "Eval" && git config user.email "eval@example.invalid"
git add -A && git commit -q -m "chore: baseline"
