#!/usr/bin/env bash
# Fallback scheduler with no LLM: the same watch cycle every hour, and a deterministic alert file when there are notifications.
# Use it with plain cron, systemd or an OpenClaw heartbeat. Needs Node 20+ and .env (see .env.example). Testnet only.
set -u
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
TW_DATA="${TW_DATA:-$PWD/data}"; mkdir -p "$TW_DATA/notify"
[ -f "$TW_DATA/config.json" ] || cp config.example.json "$TW_DATA/config.json"
while [ -z "${TW_END:-}" ] || [ "$(date -u +%s)" -lt "$TW_END" ]; do
  TS=$(date -u +%Y-%m-%dT%H-%MZ)
  if timeout 240 node src/watch-cli.mjs "$TW_DATA/config.json" "$TW_DATA/state.json" "$TW_DATA/log.jsonl" > "$TW_DATA/last-cycle.json" 2> "$TW_DATA/cycle-err.log"; then
    node scripts/alert.mjs "$TW_DATA/last-cycle.json" "$TW_DATA/notify/$TS.md" >> "$TW_DATA/runline.log"
  else
    echo "$TS CYCLE-FAIL ($(head -c 120 "$TW_DATA/cycle-err.log" | tr '\n' ' '))" >> "$TW_DATA/runline.log"
  fi
  sleep 3600
done
