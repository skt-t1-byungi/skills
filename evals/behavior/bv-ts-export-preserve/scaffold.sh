#!/usr/bin/env bash
set -euo pipefail
bash "$(dirname "$0")/../bv-ts-export-truncate/scaffold.sh" 'rm -f pending.json && node export.ts > pending.json && mv pending.json latest.json'
