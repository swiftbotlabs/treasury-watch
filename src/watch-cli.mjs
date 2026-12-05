#!/usr/bin/env node
// node src/watch-cli.mjs <config.json> <state.json> <log.jsonl>
// Runs ONE monitoring cycle (src/watch.mjs), saves the state, appends one JSON line to the log and prints the cycle as JSON.
// Meant to be called by a scheduler (Hermes cron, OpenClaw heartbeat, plain cron). Testnet payments only.
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { cycle } from "./watch.mjs";
const [cfgPath, statePath, logPath] = process.argv.slice(2);
if (!cfgPath || !statePath || !logPath) { console.error("usage: watch-cli.mjs <config.json> <state.json> <log.jsonl>"); process.exit(2); }
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
const r = await cycle(cfg, state);
writeFileSync(statePath, JSON.stringify(r.state, null, 1));
const { state: _s, ...line } = r;
// the log keeps receipts and verdicts, not raw Miner payloads
line.bought = line.bought.map(({ result, ...b }) => b);
appendFileSync(logPath, JSON.stringify(line) + "\n");
console.log(JSON.stringify(line, null, 1));
