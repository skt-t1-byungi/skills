#!/usr/bin/env bash
set -euo pipefail

mkdir -p tests
cat <<'EOF' > config.py
REQUEST_TIMEOUT_SEC = 12
MAX_RETRIES = 2
RETRY_BACKOFF_MS = 250
RETRY_STRATEGY = "linear"
EOF

cat <<'EOF' > tests/test_config.py
import unittest
import config

class ConfigTest(unittest.TestCase):
    def test_defaults(self):
        self.assertEqual(config.REQUEST_TIMEOUT_SEC, 12)
        self.assertEqual(config.MAX_RETRIES, 2)
EOF

git init -q -b main
git config user.name "Eval" && git config user.email "eval@example.invalid"
git add -A && git commit -q -m "chore: baseline"
