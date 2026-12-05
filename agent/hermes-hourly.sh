#!/usr/bin/env bash
# One Hermes Agent turn per hour: the agent reads agent/CRON.md, runs one watch cycle (discover, buy, verify), writes an alert
# file when something significant happened, and replies with one line, appended to $TW_DATA/runline.log.
# Needs: Hermes Agent installed (`hermes` on PATH, a model configured), Node 20+, and the variables in .env (see .env.example).
# Testnet only. Stops at TW_END (epoch seconds) if set.
set -u
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
export TW_HOME="$PWD" TW_DATA="${TW_DATA:-$PWD/data}"
mkdir -p "$TW_DATA/notify"
[ -f "$TW_DATA/config.json" ] || cp config.example.json "$TW_DATA/config.json"
PROMPT="$(envsubst '$TW_HOME $TW_DATA' < agent/CRON.md)"
while [ -z "${TW_END:-}" ] || [ "$(date -u +%s)" -lt "$TW_END" ]; do
  TS=$(date -u +%Y-%m-%dT%H-%MZ)
  OUT=$(timeout 300 hermes --yolo -t terminal -z "$PROMPT" 2>/dev/null)
  LINE=$(printf '%s\n' "$OUT" | grep -iE "spent .* uUSDC" | tail -1)
  [ -z "$LINE" ] && LINE="NO-REPLY (turn error)"
  echo "$TS | $LINE" >> "$TW_DATA/runline.log"
  sleep 3600
done
